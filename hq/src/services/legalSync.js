// Legal update — new court papers from נט המשפט into the legal archive (owner 2026-11-19: "update the folder on the
// drive from נט המשפט … by clicking update on the hq app … on my computer, with the chrome extension installed").
//
// Three parts work together; Joya is only the meeting point and keeps the papers a short time:
//   1. the Joya Legal browser extension (../../legal-extension) in the user's Chrome: the user logs in to נט המשפט in
//      a normal tab, the extension reads every case's paper list, fetches the papers the archive does not hold, and
//      sends them here through the open Joya page (cases, then the PDFs in small chunks);
//   2. this inbox: one folder per update run ("batch") under JOYA_LEGAL_INBOX (default ~/.joya-legal-inbox);
//   3. the legal agent on the owner's computer (~/legal/_tools/sync_agent.mjs), which holds the archive and the tools:
//      it asks for a ready batch (X-Joya-Key), files it, runs OCR / descriptions / catalog / Drive upload and reports.
//      After its report the PDFs are removed from the inbox.
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

export const INBOX = process.env.JOYA_LEGAL_INBOX || path.join(os.homedir(), '.joya-legal-inbox');
const AGENT_FILE = () => path.join(INBOX, 'agent.json');
const AGENT_ALIVE_MS = 12 * 60 * 1000; // the agent asks every few minutes
const MAX_FILE = 80 * 1024 * 1024;
const MAX_BATCH_FILES = 3000;
const OPEN_STALE_MS = 3 * 3600 * 1000; // an open batch nobody finished (the tab was closed)

const err = (code, message) => Object.assign(new Error(message), { code });

// The extension version this server's code expects = the repo's joya-extension/manifest.json (the same commit). An older
// extension in the owner's Chrome runs with no warning otherwise: on 2026-12-22/23 two runs came from a copy loaded before
// 30.11 — no file from the old interface, no court hearing list — and the page showed only "35 papers failed".
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
export const REQUIRED_EXTENSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(REPO, 'joya-extension', 'manifest.json'), 'utf8')).version || '') || null;
  } catch {
    return null;
  }
})();
const verParts = (v) => String(v || '').split('.').map((x) => Number(x) || 0);
/** Is the loaded extension (`version`) at least the required one? `{ required, loaded, ok }`; unknown versions pass. */
export function extensionCheck(version, required = REQUIRED_EXTENSION) {
  if (!version || !required) return { required, loaded: version || null, ok: true };
  const a = verParts(version), b = verParts(required);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return { required, loaded: version, ok: (a[i] || 0) > (b[i] || 0) };
  }
  return { required, loaded: version, ok: true };
}

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return d;
  }
};
const writeJson = (p, v) => {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
  fs.renameSync(tmp, p);
};
const okId = (id) => /^[a-z0-9]{6,14}-[a-f0-9]{8}$/.test(String(id || ''));
const dirOf = (id) => {
  if (!okId(id)) throw err('BAD_REQUEST', 'bad batch id');
  return path.join(INBOX, id);
};
const docNo = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw err('BAD_REQUEST', 'bad document id');
  return n;
};
const load = (id) => {
  const b = readJson(path.join(dirOf(id), 'batch.json'));
  if (!b) throw err('NOT_FOUND', 'no such update run');
  return b;
};
const save = (b) => writeJson(path.join(dirOf(b.id), 'batch.json'), b);

/** What the page shows of a batch (no paper lists). */
const brief = (b) => ({
  id: b.id,
  person: b.person,
  siteUser: b.siteUser || null,
  by: b.by,
  state: b.state, // open (the extension is sending) | ready (waits for the agent) | taken (the agent works) | done | failed
  startedAt: b.startedAt,
  finishedAt: b.finishedAt || null,
  doneAt: b.doneAt || null,
  cases: Object.keys(b.cases || {}).length,
  files: Object.keys(b.files || {}).length,
  bytes: Object.values(b.files || {}).reduce((s, f) => s + (f.bytes || 0), 0),
  summary: b.summary || null,
  step: b.step || null,
  result: b.result || null,
  error: b.error || null,
});

export function agentState() {
  const a = readJson(AGENT_FILE());
  return { online: !!a && Date.now() - new Date(a.at).getTime() < AGENT_ALIVE_MS, lastSeen: a?.at || null, host: a?.host || null };
}

export function listBatches(limit = 6) {
  if (!fs.existsSync(INBOX)) return [];
  const out = [];
  for (const d of fs.readdirSync(INBOX)) {
    if (!okId(d)) continue;
    const b = readJson(path.join(INBOX, d, 'batch.json'));
    if (!b) continue;
    if (b.state === 'open' && Date.now() - new Date(b.startedAt).getTime() > OPEN_STALE_MS) {
      b.state = 'failed';
      b.error = 'the update was not finished (the page or the court tab was closed)';
      removeFiles(b);
      save(b);
    }
    out.push(b);
  }
  return out.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)).slice(0, limit).map(brief);
}

const okPerson = (p) => /^[a-z]{2,20}$/.test(String(p || ''));
/** A run of `person` that is still open is replaced; one that waits for the agent or is being processed blocks a new one. */
function freePerson(person) {
  const busy = listBatches(20).find((b) => b.person === person && ['open', 'ready', 'taken'].includes(b.state));
  if (busy && busy.state !== 'open') throw err('CONFLICT', 'an update of this archive is still being processed');
  if (busy) {
    // a run that was started and left: close it, its papers are asked again
    const old = load(busy.id);
    old.state = 'failed';
    old.error = 'replaced by a new update run';
    removeFiles(old);
    save(old);
  }
}

// Since 2026-11-28 (owner: "use the person logged in on the court site as the indicator of the correct storage") a run
// starts WITHOUT a person: the extension finds out whose login it is (a probe case of each archive) and tells us with
// setPerson. A person given here is still accepted (the old page).
export function start({ person = null, by }) {
  if (person != null && person !== '' && !okPerson(person)) throw err('BAD_REQUEST', 'bad person');
  person = person || null;
  if (person) freePerson(person);
  const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const b = { id, person, by: by || null, state: 'open', startedAt: new Date().toISOString(), cases: {}, files: {} };
  save(b);
  return brief(b);
}

/** The extension found whose court login it is: the run now belongs to that person's archive. */
export function setPerson(id, { person, siteUser } = {}) {
  const b = load(id);
  if (b.state !== 'open') throw err('CONFLICT', 'this update run is closed');
  if (!okPerson(person)) throw err('BAD_REQUEST', 'bad person');
  if (b.person && b.person !== person) throw err('CONFLICT', `this run belongs to ${b.person}`);
  if (!b.person) {
    const me = b.id;
    const busy = listBatches(20).find((x) => x.id !== me && x.person === person && ['open', 'ready', 'taken'].includes(x.state));
    if (busy && busy.state !== 'open') throw err('CONFLICT', 'an update of this archive is still being processed');
    if (busy) freePerson(person);
  }
  b.person = person;
  if (siteUser) b.siteUser = String(siteUser).slice(0, 80); // the name the court page showed, for the record
  save(b);
  return brief(b);
}

const CASE_FIELDS = ['caseID', 'number', 'name', 'court', 'type', 'subject', 'status'];
const ROW_FIELDS = ['DocumentID', 'DocumentType', 'DocumentDesc', 'PresentationDate', 'CasePartyDisplayName', 'attachmentOf'];
// the court's own hearing list (2026-12-13; the site's real fields confirmed 2026-12-24): the first six always, the rest when the site gave them
const SITTING_FIELDS = { date: 10, time: 5, type: 80, status: 40, judge: 80, hall: 120, typeNote: 160, court: 80, link: 300, postponed: 10 };
const SITTING_CORE = new Set(['date', 'time', 'type', 'status', 'judge', 'hall']);
const HALVES = new Set(['past', 'future']);
const str = (v, n) => String(v ?? '').slice(0, n);

/**
 * One case as the extension read it from the site: its details, the full list of its papers (`rows`), and — since
 * 2026-12-13 — the court's own hearing list (`sittings`, with `sittingsAt`) read from the new interface for every open case.
 * A call with sittings and no rows keeps the rows an earlier call of this run sent (and the other way round).
 */
export function putCase(id, c) {
  const b = load(id);
  if (b.state !== 'open') throw err('CONFLICT', 'this update run is closed');
  if (!b.person) throw err('CONFLICT', 'whose archive this run is was not told yet (setPerson)');
  if (!/^\d+-\d\d-\d\d$/.test(String(c?.number || '')) || !Number.isInteger(Number(c?.caseID))) throw err('BAD_REQUEST', 'bad case');
  const prev = b.cases[String(c.number)] || {};
  const rows = Array.isArray(c.rows) && c.rows.length
    ? c.rows.slice(0, 5000).map((r) => {
        const o = {};
        for (const k of ROW_FIELDS) o[k] = k === 'DocumentID' || k === 'attachmentOf' ? Number(r?.[k]) || 0 : str(r?.[k], 400);
        return o;
      }).filter((r) => r.DocumentID > 0)
    : prev.rows || [];
  const o = { rows };
  for (const k of CASE_FIELDS) o[k] = k === 'caseID' ? Number(c.caseID) : str(c[k] || prev[k], 300);
  if (Array.isArray(c.sittings)) {
    o.sittings = c.sittings.slice(0, 400).map((s) => {
      const x = {};
      for (const [k, n] of Object.entries(SITTING_FIELDS)) {
        const v = k === 'link' && !/^https?:\/\//.test(String(s?.link || '')) ? '' : str(s?.[k], n);
        if (v || SITTING_CORE.has(k)) x[k] = v;
      }
      if (Number(s?.documentID) > 0) x.documentID = Number(s.documentID);
      if (s?.isFuture != null) x.isFuture = !!s.isFuture;
      return x;
    }).filter((x) => /^\d\d\/\d\d\/\d{4}$|^\d{4}-\d\d-\d\d$/.test(x.date));
    o.sittingsAt = new Date().toISOString();
    // the site answered one of the two lists only (its 500 on some cases): `sittingsPartial` = the half this list IS; the archive keeps its stored rows of the other half
    if (HALVES.has(c.sittingsPartial)) o.sittingsPartial = c.sittingsPartial;
    if (c.judges) o.judges = str(c.judges, 200);
  } else if (prev.sittings) Object.assign(o, { sittings: prev.sittings, sittingsAt: prev.sittingsAt, ...(prev.sittingsPartial ? { sittingsPartial: prev.sittingsPartial } : {}), ...(prev.judges ? { judges: prev.judges } : {}) });
  b.cases[o.number] = o;
  save(b);
  return { ok: true, rows: rows.length, ...(o.sittings ? { sittings: o.sittings.length } : {}) };
}

/** A piece of one paper; the last piece closes the file after a check that it is a PDF. */
export function putChunk(id, { doc, caseNumber, index, last }, buf) {
  const b = load(id);
  if (b.state !== 'open') throw err('CONFLICT', 'this update run is closed');
  const n = docNo(doc);
  if (!b.cases[caseNumber]) throw err('BAD_REQUEST', 'the case of this paper was not sent first');
  if (!Buffer.isBuffer(buf) || !buf.length) throw err('BAD_REQUEST', 'empty piece');
  if (Object.keys(b.files).length >= MAX_BATCH_FILES && !b.files[n]) throw err('BAD_REQUEST', 'too many papers in one update run');
  const part = path.join(dirOf(id), `${n}.part`);
  const i = Number(index) || 0;
  if (i === 0) fs.writeFileSync(part, buf, { mode: 0o600 });
  else {
    if (!fs.existsSync(part)) throw err('BAD_REQUEST', 'the first piece is missing');
    if (fs.statSync(part).size + buf.length > MAX_FILE) {
      fs.rmSync(part, { force: true });
      throw err('BAD_REQUEST', 'the paper is too big');
    }
    fs.appendFileSync(part, buf);
  }
  if (!last) return { ok: true };
  const fd = fs.openSync(part, 'r');
  const head = Buffer.alloc(5);
  fs.readSync(fd, head, 0, 5, 0);
  fs.closeSync(fd);
  if (head.toString('latin1') !== '%PDF-') {
    fs.rmSync(part, { force: true });
    throw err('BAD_REQUEST', 'the file is not a PDF');
  }
  fs.renameSync(part, path.join(dirOf(id), `${n}.pdf`));
  b.files[n] = { case: caseNumber, bytes: fs.statSync(path.join(dirOf(id), `${n}.pdf`)).size };
  save(b);
  return { ok: true, saved: true, bytes: b.files[n].bytes };
}

/**
 * A JSON value kept small enough to store: the failure lists are cut to their first rows, with a count of every
 * reason (`whyCounts`), and anything still too long is dropped — never cut as text (a cut JSON string does not parse;
 * on 2026-11-28 a run with 277 failed papers crashed here and the run stayed open).
 */
const MAX_LIST = 40;
export function compact(v, max = 20000) {
  if (!v || typeof v !== 'object') return null;
  const o = { ...v };
  for (const k of ['failedPapers', 'failedCases']) {
    if (!Array.isArray(o[k])) continue;
    const whyCounts = {};
    for (const x of o[k]) whyCounts[String(x?.why ?? '')] = (whyCounts[String(x?.why ?? '')] || 0) + 1;
    o[`${k}Count`] = o[k].length;
    o[`${k}Why`] = whyCounts;
    o[k] = o[k].slice(0, MAX_LIST);
  }
  const s = JSON.stringify(o);
  if (s.length <= max) return JSON.parse(s);
  for (const k of ['failedPapers', 'failedCases']) delete o[k];
  const t = JSON.stringify(o);
  return t.length <= max ? JSON.parse(t) : { truncated: true };
}

/** The extension is done: the batch waits for the agent (or is closed at once when nothing new came). */
export function finish(id, summary) {
  const b = load(id);
  if (b.state !== 'open') return brief(b);
  b.finishedAt = new Date().toISOString();
  b.summary = compact(summary);
  for (const f of fs.readdirSync(dirOf(id))) if (f.endsWith('.part')) fs.rmSync(path.join(dirOf(id), f), { force: true });
  if (!b.person) {
    b.state = 'failed';
    b.doneAt = b.finishedAt;
    b.error = 'the court login did not match any archive';
    removeFiles(b);
  } else if (!Object.keys(b.files).length && !b.summary?.newCases && !Object.values(b.cases || {}).some((c) => c.sittings)) {
    b.state = 'done';
    b.doneAt = b.finishedAt;
    b.result = { nothingNew: true };
  } else b.state = 'ready'; // new papers, or the court's hearing lists to refresh — the agent files them
  save(b);
  return brief(b);
}

/** An update that was left in the middle (the court tab or the page was closed, the user stopped it): close it. */
export function cancel(id, why) {
  const b = load(id);
  if (b.state !== 'open') return brief(b);
  b.state = 'failed';
  b.doneAt = new Date().toISOString();
  b.error = String(why || 'cancelled').slice(0, 300);
  removeFiles(b);
  save(b);
  return brief(b);
}

function removeFiles(b) {
  const d = dirOf(b.id);
  if (!fs.existsSync(d)) return;
  for (const f of fs.readdirSync(d)) if (/\.(pdf|part)$/.test(f)) fs.rmSync(path.join(d, f), { force: true });
}

// ---------------------------------------------------------------- the agent's side (X-Joya-Key)

/** The agent says it is alive and gets the oldest batch that waits (with the manifest that file_in.mjs reads). */
export function agentPoll({ host } = {}) {
  writeJson(AGENT_FILE(), { at: new Date().toISOString(), host: String(host || '').slice(0, 80) });
  const ids = fs.readdirSync(INBOX).filter(okId).sort();
  for (const id of ids) {
    const b = readJson(path.join(INBOX, id, 'batch.json'));
    if (!b || !b.person || (b.state !== 'ready' && b.state !== 'taken')) continue;
    b.state = 'taken';
    b.takenAt = new Date().toISOString();
    save(b);
    const byCase = {};
    for (const [doc, f] of Object.entries(b.files)) (byCase[f.case] ||= {})[doc] = `${doc}.pdf`;
    return {
      batch: {
        id: b.id,
        by: b.by,
        files: Object.entries(b.files).map(([doc, f]) => ({ doc: Number(doc), bytes: f.bytes })),
        manifest: { person: b.person, cases: Object.values(b.cases).map((c) => ({ ...c, files: byCase[c.number] || {} })) },
      },
    };
  }
  return { batch: null };
}

export function agentFile(id, doc) {
  const p = path.join(dirOf(id), `${docNo(doc)}.pdf`);
  if (!fs.existsSync(p)) throw err('NOT_FOUND', 'no such paper in this update run');
  return p;
}

/** The agent's progress and end: step = a short line while it works; state done / failed closes the batch. */
export function agentReport(id, { state, step, result, error } = {}) {
  const b = load(id);
  writeJson(AGENT_FILE(), { ...(readJson(AGENT_FILE()) || {}), at: new Date().toISOString() });
  if (step) b.step = String(step).slice(0, 200);
  if (state === 'done' || state === 'failed') {
    b.state = state;
    b.doneAt = new Date().toISOString();
    b.step = null;
    b.result = compact(result);
    b.error = error ? String(error).slice(0, 500) : null;
    if (state === 'done') removeFiles(b); // the papers now live in the archive
  }
  save(b);
  return { ok: true };
}
