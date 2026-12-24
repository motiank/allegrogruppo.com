// The manager of an update run. Started only by the Joya HQ System page (through hq.js). Two jobs share it:
//   job 'legal' (this file) — נט המשפט:
//   1. opens נט המשפט in a normal tab and waits until the USER has logged in (it never touches the login);
//   1b. finds out WHOSE login it is (owner 2026-11-28, no archive picker): the ID number the personal area shows, hashed
//       with each archive's salt against its `idHash`; else it opens a probe case of each archive — a case only that
//       person is a party of — and the one whose paper folder opens names the archive; Joya is told;
//   2. for every open case of the plan: finds the case, opens its paper folder, reads the paper list (the old interface
//      has the complete list) and fetches every paper the archive does not hold from the old interface itself — the page
//      sends the download request, the site's file link is read from the request log (2026-11-30; real text PDFs);
//      a paper the old interface refuses is noted;
//   3. switches the same tab to the NEW interface (the site's own link, same login) and asks its data service for the
//      pages of every noted paper (court_new.js: page pictures → one PDF), which goes to the Joya page;
//   3b. reads the court's OWN hearing list of every open case from the new interface (2026-12-13) and sends it to Joya;
//   4. tells Joya it is done. Nothing is saved on this computer.
//   job 'bank' (bank-run.js) — the Bank Hapoalim business site: the new moves and the new cheque pictures.
//   job 'beecomm' (beecomm-run.js) — Beecomm's API, fetched from this browser with the server's token (no tab, no login).
// One run at a time in this browser, whichever job; every progress message carries its `job`.
importScripts('bank-run.js', 'beecomm-run.js');
const COURT = 'https://securesso.court.gov.il/Ngcs.Web.Secured/';
const START = COURT + 'PersonalAreaPage.aspx';
const NEW_UI = 'https://securesso.court.gov.il/NGCS.Web.Secured.LE/';
const NEW_START = NEW_UI + 'le/cases';
const CHUNK = 700 * 1024; // pieces small enough for any upload limit on the way
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let run = null; // one run at a time: { port, tabId, stop, ... }
const pending = new Map(); // upload requests waiting for the Joya page's answer

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'joya-hq') return;
  port.onMessage.addListener((m) => {
    if (m.type === 'ping') return;
    if (m.type === 'uploaded') { const p = pending.get(m.reqId); if (p) { pending.delete(m.reqId); p(m); } return; }
    const job = m.job === 'bank' ? 'bank' : m.job === 'beecomm' ? 'beecomm' : 'legal';
    if (m.type === 'status') return port.postMessage({ type: 'progress', job, phase: run && run.job === job ? 'running' : 'idle', text: run && run.job === job ? run.last : '' });
    if (m.type === 'stop') { if (run && run.job === job) run.stop = true; return; }
    if (m.type === 'start') {
      if (run) return port.postMessage({ type: 'progress', job, phase: 'error', text: `an update (${run.job}) is already running in this browser` });
      run = { port, stop: false, last: '', job };
      const r = run;
      const work = job === 'bank' ? self.joyaBank.update(r, m) : job === 'beecomm' ? self.joyaBeecomm.update(r, m) : update(r, m);
      work.catch((e) => say(r, 'error', String(e.message || e))).finally(() => { if (run === r) run = null; });
    }
  });
  port.onDisconnect.addListener(() => { if (run && run.port === port) run.stop = true; });
});

function say(r, phase, text, extra = {}) {
  r.last = text;
  if (extra.person) r.person = extra.person;
  try { r.port.postMessage({ type: 'progress', job: r.job || 'legal', phase, text, person: r.person || null, ...extra }); } catch { r.stop = true; }
}

function toJoya(r, path, body) {
  // body: { json } or { b64 [, contentType] }; answered by hq.js after the same-origin request (a bare path = GET)
  return new Promise((resolve, reject) => {
    const reqId = Math.random().toString(36).slice(2);
    const t = setTimeout(() => { pending.delete(reqId); reject(new Error('Joya did not answer (is the Joya page still open?)')); }, 120000);
    pending.set(reqId, (m) => { clearTimeout(t); m.ok ? resolve(m.data) : reject(new Error(`Joya: ${m.data?.error || m.status}`)); });
    try { r.port.postMessage({ type: 'upload', reqId, path, ...body }); } catch (e) { clearTimeout(t); pending.delete(reqId); reject(e); }
  });
}

const tabInfo = (id) => chrome.tabs.get(id).catch(() => null);
const ask = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg).catch(() => null);

/** Wait until the tab finished loading and the court script answers; returns its "where" answer, or null on timeout. */
async function settled(r, ms = 45000) {
  const end = Date.now() + ms;
  await sleep(1200);
  while (Date.now() < end && !r.stop) {
    const t = await tabInfo(r.tabId);
    if (!t) throw new Error('the נט המשפט tab was closed');
    if (t.status === 'complete' && t.url?.startsWith(COURT)) {
      const w = await ask(r.tabId, { cmd: 'where' });
      if (w) return w;
    }
    await sleep(800);
  }
  return null;
}

/** The user logs in by himself in the tab; wait (up to 15 minutes) until the personal area shows. */
async function waitForLogin(r) {
  const end = Date.now() + 15 * 60 * 1000;
  let told = false;
  while (Date.now() < end && !r.stop) {
    const t = await tabInfo(r.tabId);
    if (!t) throw new Error('the נט המשפט tab was closed');
    if (t.status === 'complete' && t.url?.startsWith(COURT)) {
      const w = await ask(r.tabId, { cmd: 'where' });
      if (w?.hasSearch) return true;
    } else if (!told && t.url && !t.url.startsWith(COURT)) {
      told = true;
      say(r, 'login', 'log in to נט המשפט in the tab that opened');
    }
    await sleep(1500);
  }
  return false;
}

const bytesToB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

/**
 * Move the tab to the new interface (the site's own link when the page has one, else its address) and wait until its
 * page script answers; a login page on the way is the user's to pass. false = no new interface within 15 minutes / stopped.
 */
async function switchToNewUi(r) {
  const link = await ask(r.tabId, { cmd: 'newUiLink' });
  await chrome.tabs.update(r.tabId, { url: link?.href || NEW_START });
  const end = Date.now() + 15 * 60 * 1000;
  let told = false, pushed = false;
  while (Date.now() < end && !r.stop) {
    await sleep(1500);
    const t = await tabInfo(r.tabId);
    if (!t) throw new Error('the נט המשפט tab was closed');
    if (t.status !== 'complete') continue;
    if (t.url?.startsWith(NEW_UI)) { const w = await ask(r.tabId, { cmd: 'whereNew' }); if (w?.ready) return true; }
    else if (/login\.gov\.il/.test(t.url || '')) { if (!told) { told = true; say(r, 'login', 'log in again in the נט המשפט tab (the new interface)'); } }
    else if (!pushed && t.url?.startsWith(COURT)) { pushed = true; await chrome.tabs.update(r.tabId, { url: NEW_START }); } // the link led back to the old interface: go by address
  }
  return false;
}

/** One paper from the new interface's data service (court_new.js): its bytes, or an Error with the site's reason. */
async function fetchPaperNew(r, documentId, caseId) {
  const t = await tabInfo(r.tabId);
  if (!t) throw new Error('the נט המשפט tab was closed');
  if (/login\.gov\.il/.test(t.url || '')) throw new Error('LOGIN');
  const a = await ask(r.tabId, { cmd: 'paper', documentId, caseId });
  if (!a) throw new Error('the new interface page did not answer');
  if (!a.ok) throw new Error(a.error || 'no pages');
  const u8 = Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0));
  if (String.fromCharCode(...u8.subarray(0, 5)) !== '%PDF-') throw new Error('the file is not a PDF');
  return u8;
}

/**
 * One paper from the OLD interface — a real text PDF, the complete list's own file (2026-11-30). The page sends the
 * "הורדת מסמך" request itself (court.js `paperRequest`, same origin — a request sent from here was refused with 403 since
 * 2026-11-21); the site answers with the file's link (a signed address at its file store), which shows up in the browser's
 * request log below; the file is read from that link. Works only while the tab shows the paper's own case.
 */
let fileLink = null; // { tabId, resolve } while one request waits for its link
const sawLink = (d, url) => {
  if (!fileLink || d.tabId !== fileLink.tabId || d.method !== 'POST' || !url) return;
  const p = fileLink; fileLink = null;
  try { p.resolve(new URL(url, d.url).href); } catch { p.resolve(null); }
};
chrome.webRequest.onBeforeRedirect.addListener((d) => sawLink(d, d.redirectUrl), { urls: [COURT + '*'] });
chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (d.statusCode >= 300 && d.statusCode < 400) sawLink(d, (d.responseHeaders || []).find((h) => /^location$/i.test(h.name))?.value);
}, { urls: [COURT + '*'] }, ['responseHeaders']);

async function fetchPaperOld(r, arg) {
  const link = new Promise((resolve) => { fileLink = { tabId: r.tabId, resolve }; });
  const a = await ask(r.tabId, { cmd: 'paperRequest', arg });
  if (!a?.ok) { fileLink = null; throw new Error(a?.error || 'the old interface page did not answer'); }
  const url = await Promise.race([link, sleep(15000).then(() => null)]);
  fileLink = null;
  if (!url) throw new Error('the file link was not seen in the request log');
  if (/login\.gov\.il/.test(url)) throw new Error('LOGIN');
  if (new URL(url).host === 'securesso.court.gov.il') throw new Error('the old interface sent a page, not a file');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the file store answered ${res.status}`);
  const u8 = new Uint8Array(await res.arrayBuffer());
  if (String.fromCharCode(...u8.subarray(0, 5)) !== '%PDF-') throw new Error('the file is not a PDF');
  return u8;
}

/** Hand one paper's bytes to Joya in parts (through the Joya page, with its login). */
async function sendPaper(r, batchId, caseNumber, doc, u8) {
  const n = Math.max(1, Math.ceil(u8.length / CHUNK));
  for (let i = 0; i < n; i++) {
    const part = u8.subarray(i * CHUNK, (i + 1) * CHUNK);
    await toJoya(r, `/legal/sync/${batchId}/file?doc=${doc}&case=${encodeURIComponent(caseNumber)}&i=${i}&last=${i === n - 1 ? 1 : 0}`, { b64: bytesToB64(part) });
  }
}

/** Open one case's paper folder; returns the rows answer, or throws. Retries once from the personal area. */
async function openCase(r, number) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let w = await ask(r.tabId, { cmd: 'where' });
    if (!w?.hasSearch) {
      await chrome.tabs.update(r.tabId, { url: START });
      w = await settled(r);
      if (!w?.hasSearch) { if (!(await waitForLogin(r))) throw new Error('LOGIN'); }
    }
    const o = await ask(r.tabId, { cmd: 'openCase', number });
    if (!o?.ok) throw new Error(o?.error || 'could not search the case');
    w = await settled(r);
    if (!w || w.generalError) { await sleep(3000); continue; }
    const p = await ask(r.tabId, { cmd: 'openPaperFolder' });
    if (!p?.ok) { if (attempt) throw new Error(p?.error || 'no paper folder'); continue; }
    w = await settled(r);
    if (!w || w.generalError) { await sleep(3000); continue; }
    // the grid fills a moment after the page; the first page after a case switch can still show the old case
    for (let i = 0; i < 15 && !r.stop; i++) {
      const rows = await ask(r.tabId, { cmd: 'rows' });
      if (rows?.ok && rows.firstCase === number && /PresentDocument/i.test(rows.path || '')) return rows;
      await sleep(1500);
    }
  }
  throw new Error('the paper list of the case did not open');
}

const sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Whose login is this? First by the ID number the personal area shows (owner 2026-11-28): its salted hash against each
 * archive's `idHash` (the number itself goes nowhere). Else the first archive whose probe case opens (its paper folder
 * is found). null = none of them.
 */
async function whoseLogin(r, plans, mine) {
  const order = [...plans].sort((a, b) => (a.person === mine ? -1 : 0) - (b.person === mine ? -1 : 0));
  const w = await ask(r.tabId, { cmd: 'where' });
  if (w?.idNumber) {
    for (const p of order) if (p.idSalt && p.idHash && (await sha256(`${p.idSalt}:${w.idNumber}`)) === p.idHash) return p.person;
    if (order.every((p) => p.idHash)) return null; // every archive has a number and this is none of them — no need to try the probes
  }
  for (const p of order) {
    for (const probe of p.probes || []) {
      if (r.stop) return null;
      say(r, 'probe', `${probe.number}`, { person: null });
      try {
        await openCase(r, probe.number);
        return p.person;
      } catch (e) {
        if (e.message === 'LOGIN' || /tab was closed/.test(e.message || '')) throw e;
        // not this person's case (or the site did not answer): try the next probe
      }
    }
  }
  return null;
}

async function update(r, m) {
  const { batchId, only } = m;
  let { person, plan } = m;
  const plans = Array.isArray(m.plans) ? m.plans : plan ? [plan] : [];
  let cases = [];
  const pick = () => { cases = (plan?.cases || []).filter((c) => c.open && (!only || only.includes(c.number))); };
  // newest first: the case number ends with month-year
  const ym = (n) => { const m = /-(\d\d)-(\d\d)$/.exec(n || ''); return m ? Number(m[2]) * 100 + Number(m[1]) : 0; };
  const sum = { person, extension: chrome.runtime.getManifest().version, casesPlanned: 0, casesChecked: 0, newPapers: 0, bytes: 0, failedCases: [], failedPapers: [], stopped: false };

  // However the run ends, Joya is told: papers already fetched go on to processing; a run with none is closed,
  // so the update button is free again at once.
  const close = async (why) => {
    sum.stopped = !!r.stop;
    if (why) sum.error = why;
    r.stop = false; // the closing message must still go out
    try {
      if (!sum.newPapers && (why || sum.stopped)) {
        await toJoya(r, `/legal/sync/${batchId}/cancel`, { json: { why: why || 'stopped by the user' } });
        say(r, why ? 'error' : 'stopped', why || 'stopped', { summary: sum });
      } else {
        const b = await toJoya(r, `/legal/sync/${batchId}/finish`, { json: { summary: sum } });
        say(r, why ? 'error' : 'done', why ? `${why} — ${sum.newPapers} papers were kept` : `checked ${sum.casesChecked} cases, ${sum.newPapers} new papers`, { summary: sum, batch: b });
      }
    } catch (e) {
      say(r, 'error', why || String(e.message || e), { summary: sum });
    }
  };

  try {
  const tab = await chrome.tabs.create({ url: START, active: true });
  r.tabId = tab.id;
  say(r, 'login', 'log in to נט המשפט in the tab that opened');
  if (!(await waitForLogin(r))) return close(r.stop ? '' : 'no login within 15 minutes');

  if (!person) {
    // whose login? (the page sent every archive's plan)
    person = await whoseLogin(r, plans, m.mine);
    if (r.stop) return close('');
    if (!person) { say(r, 'nomatch', 'the court login matches no archive'); return close('the court login matches no archive'); }
    plan = plans.find((p) => p.person === person);
    const w = await ask(r.tabId, { cmd: 'where' });
    const masked = w?.idNumber ? `***${w.idNumber.slice(-3)}` : ''; // for the run's record only
    await toJoya(r, `/legal/sync/${batchId}/person`, { json: { person, siteUser: [w?.userName || '', masked].filter(Boolean).join(' ') } });
    say(r, 'person', person, { person });
  }
  sum.person = person;
  pick();
  cases.sort((a, b) => ym(b.number) - ym(a.number));
  sum.casesPlanned = cases.length;
  const todo = []; // the papers the old interface refused — for the new interface, after every list was read
  const sent = new Set(); // document ids already handed to Joya in this run
  const noFolder = []; // cases without a paper folder in the old interface — listed from the new interface in phase 2
  sum.oldPapers = 0;

  for (let i = 0; i < cases.length && !r.stop; i++) {
    const c = cases[i];
    say(r, 'case', `${i + 1}/${cases.length} ${c.number}`, { done: i, total: cases.length, newPapers: sum.newPapers });
    try {
      const rows = await openCase(r, c.number);
      const have = new Set(c.ids || []);
      const seen = new Set();
      const missing = rows.rows.filter((x) => x.DocumentID && !have.has(x.DocumentID) && !seen.has(x.DocumentID) && seen.add(x.DocumentID));
      sum.casesChecked++;
      if (!missing.length) continue;
      const caseId = rows.caseId || c.caseID;
      if (!caseId) throw new Error('the case id was not found on the page');
      await toJoya(r, `/legal/sync/${batchId}/case`, { json: { caseID: caseId, number: c.number, name: c.name || '', rows: rows.rows } });
      // first the old interface's own files (real text PDFs, every listed paper), while the tab shows this case;
      // what it refuses waits for the new interface (phase 2)
      let got = 0;
      for (let k = 0; k < missing.length && !r.stop; k++) {
        const d = missing[k];
        if (sent.has(d.DocumentID)) continue; // fetched before the login ended
        say(r, 'case', `${i + 1}/${cases.length} ${c.number}: paper ${k + 1}/${missing.length}`, { done: i, total: cases.length, newPapers: sum.newPapers, toFetch: todo.length });
        try {
          const u8 = await fetchPaperOld(r, `${caseId}&${d.DocumentID}&${rows.argTail || '1'}`);
          await sendPaper(r, batchId, c.number, d.DocumentID, u8);
          sent.add(d.DocumentID);
          sum.newPapers++; sum.oldPapers++; sum.bytes += u8.length; got++;
        } catch (e) {
          if (e.message === 'LOGIN' || /tab was closed/.test(e.message || '')) throw e;
          todo.push({ caseNumber: c.number, caseId, doc: d.DocumentID, type: d.DocumentType, oldWhy: String(e.message || e).slice(0, 80) });
        }
        await sleep(1200);
      }
      say(r, 'case', `${i + 1}/${cases.length} ${c.number}: ${missing.length} new, ${got} fetched`, { done: i + 1, total: cases.length, newPapers: sum.newPapers, toFetch: todo.length });
    } catch (e) {
      if (e.message === 'LOGIN') {
        say(r, 'login', 'the login ended — log in again in the נט המשפט tab');
        if (!(await waitForLogin(r))) break;
        i--; // the same case again
        continue;
      }
      if (/tab was closed/.test(e.message || '')) throw e;
      // an insolvency case (חדל"ת, פר"ק) has no paper folder in the old interface: its list comes from the new one (phase 2)
      if (/paper folder/.test(e.message || '') && c.caseID) { noFolder.push(c); continue; }
      sum.failedCases.push({ case: c.number, why: String(e.message || e).slice(0, 160) });
    }
  }

  // phase 2: the noted papers, from the new interface (same login, same tab)
  if ((todo.length || noFolder.length) && !r.stop) {
    say(r, 'switch', `${todo.length} papers to fetch`, { toFetch: todo.length });
    if (!(await switchToNewUi(r))) { if (!r.stop) for (const x of todo) sum.failedPapers.push({ case: x.caseNumber, doc: x.doc, type: x.type, why: 'the new interface did not open' }); }
    else {
      sum.via = 'new-ui';
      sum.newUiCases = {};   // caseNumber → { listed, errors } from opening the case on the new interface
      const listed = new Map();   // caseId → Set of the document ids the new interface lists, or null when opening failed
      // the cases without a paper folder: the new interface's lists are their paper list
      for (const c of noFolder) {
        if (r.stop) break;
        say(r, 'case', `${c.number}: its list from the new interface (no paper folder in the old one)`, { toFetch: todo.length, newPapers: sum.newPapers });
        try {
          const o = await ask(r.tabId, { cmd: 'openCase', caseId: c.caseID });
          if (!o) { const t = await tabInfo(r.tabId); if (!t) throw new Error('the נט המשפט tab was closed'); throw new Error(/login\.gov\.il/.test(t.url || '') ? 'LOGIN' : 'the new interface page did not answer'); }
          sum.newUiCases[c.number] = { listed: o.ids?.length || 0, errors: (o.errors || []).slice(0, 4), noFolder: true };
          if (!o.ok || !o.rows?.length) throw new Error('no paper folder in the old interface and no list in the new one');
          listed.set(c.caseID, new Set(o.ids));
          const have = new Set(c.ids || []);
          const missing = o.rows.filter((x) => !have.has(x.DocumentID) && !sent.has(x.DocumentID));
          sum.casesChecked++;
          if (!missing.length) continue;
          await toJoya(r, `/legal/sync/${batchId}/case`, { json: { caseID: c.caseID, number: c.number, name: c.name || '', rows: o.rows } });
          for (const d of missing) todo.push({ caseNumber: c.number, caseId: c.caseID, doc: d.DocumentID, type: d.DocumentType, oldWhy: 'no paper folder in the old interface' });
        } catch (e) {
          if (e.message === 'LOGIN') { say(r, 'login', 'the login ended — log in again in the נט המשפט tab'); if (!(await switchToNewUi(r))) break; noFolder.push(c); continue; }
          if (/tab was closed/.test(e.message || '')) throw e;
          sum.failedCases.push({ case: c.number, why: String(e.message || e).slice(0, 160) });
        }
      }
      for (let k = 0; k < todo.length && !r.stop; k++) {
        const x = todo[k];
        say(r, 'paper', `${x.caseNumber}: ${k + 1}/${todo.length}`, { done: k, total: todo.length, newPapers: sum.newPapers });
        try {
          if (!listed.has(x.caseId)) {   // the pages come only after the case was opened in the new interface (its own lists)
            const o = await ask(r.tabId, { cmd: 'openCase', caseId: x.caseId });
            listed.set(x.caseId, o?.ok ? new Set(o.ids) : null);
            sum.newUiCases[x.caseNumber] = { listed: o?.ids?.length || 0, errors: (o?.errors || []).slice(0, 4) };
            if (!o) { const t = await tabInfo(r.tabId); if (!t) throw new Error('the נט המשפט tab was closed'); if (/login\.gov\.il/.test(t.url || '')) throw new Error('LOGIN'); }
          }
          const u8 = await fetchPaperNew(r, x.doc, x.caseId);
          await sendPaper(r, batchId, x.caseNumber, x.doc, u8);
          sum.newPapers++;
          sum.bytes += u8.length;
        } catch (e) {
          if (e.message === 'LOGIN') {
            say(r, 'login', 'the login ended — log in again in the נט המשפט tab');
            if (!(await switchToNewUi(r))) break;
            listed.delete(x.caseId);   // a new session: open the case again
            k--; // the same paper again
            continue;
          }
          if (/tab was closed/.test(e.message || '')) throw e;
          let why = String(e.message || e).slice(0, 120);
          const ids = listed.get(x.caseId);
          if (/^no pages on the new site/.test(why) && ids) why = ids.has(x.doc) ? 'no pages on the new site (the case lists it)' : 'not in the new interface (only the old one has it)';
          else if (/^no pages on the new site/.test(why) && ids === null) why = 'no pages on the new site (the case could not be opened there)';
          if (x.oldWhy) why = `${x.oldWhy}; new interface: ${why}`.slice(0, 160);
          sum.failedPapers.push({ case: x.caseNumber, doc: x.doc, type: x.type, why });
        }
        await sleep(800);
      }
    }
  }

  // phase 3 (owner 2026-12-13: "it is crucial to be accurate about when and where discussions are going to take place"): the court's
  // OWN hearing list of EVERY open case, from the new interface's two Sittings lists (3 small requests a case) — the timetable's
  // first source in Joya. Sent as the case's `sittings`; the archive replaces its stored list with it on every run.
  if (!r.stop) {
    const open = cases.filter((c) => c.caseID);
    if (!open.length) { sum.calendarCases = 0; sum.calendarError = 'no open case with a case id in the plan'; }
    else {
      say(r, 'calendar', `0/${open.length}`, { done: 0, total: open.length, newPapers: sum.newPapers });
      let inNew = !!(await ask(r.tabId, { cmd: 'whereNew' }))?.ready;
      if (!inNew) inNew = await switchToNewUi(r);
      if (!inNew) { if (!r.stop) sum.calendarError = 'the new interface did not open — the hearing lists were not read'; }
      else {
        sum.calendarCases = 0; sum.calendarFailed = []; sum.calendarPartial = []; sum.calendarNoFuture = []; // noFuture = the site's 500 on an empty future list (read as no hearing ahead)
        for (let i = 0; i < open.length && !r.stop; i++) {
          const c = open[i];
          say(r, 'calendar', `${i + 1}/${open.length} ${c.number}`, { done: i, total: open.length, newPapers: sum.newPapers });
          try {
            let o = await ask(r.tabId, { cmd: 'openCase', caseId: c.caseID, sittingsOnly: true });
            if (o && !o.sittingsOk) { await sleep(2500); o = await ask(r.tabId, { cmd: 'openCase', caseId: c.caseID, sittingsOnly: true }); } // the site answers 500 now and then — once more
            if (!o) { const t = await tabInfo(r.tabId); if (!t) throw new Error('the נט המשפט tab was closed'); throw new Error(/login\.gov\.il/.test(t.url || '') ? 'LOGIN' : 'the new interface page did not answer'); }
            if (!o.sittingsOk && !o.sittingsHalf) throw new Error((o.errors || []).join('; ').slice(0, 160) || 'the hearing lists did not answer');
            await toJoya(r, `/legal/sync/${batchId}/case`, { json: { caseID: c.caseID, number: c.number, name: c.name || '', sittings: o.sittings, judges: o.details?.judges || '', ...(o.sittingsOk ? {} : { sittingsPartial: o.sittingsHalf }) } });
            if (o.sittingsOk) { sum.calendarCases++; if (o.noFuture) sum.calendarNoFuture.push(c.number); }
            else sum.calendarPartial.push({ case: c.number, half: o.sittingsHalf, why: (o.errors || []).filter((x) => /^Sittings/.test(x)).join('; ').slice(0, 160) }); // one half answered, the other did not
            if (!sum.calendarSample && o.sittings[0]) sum.calendarSample = o.sittings[0]; // the first real run shows the site's field names (raw)
          } catch (e) {
            if (e.message === 'LOGIN') { say(r, 'login', 'the login ended — log in again in the נט המשפט tab'); if (!(await switchToNewUi(r))) break; i--; continue; }
            if (/tab was closed/.test(e.message || '')) throw e;
            sum.calendarFailed.push({ case: c.number, why: String(e.message || e).slice(0, 120) });
          }
          await sleep(500);
        }
      }
    }
  }
  } catch (e) {
    return close(String(e.message || e));
  }
  return close('');
}
