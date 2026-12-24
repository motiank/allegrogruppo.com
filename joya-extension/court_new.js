// Runs inside the NEW נט המשפט interface (…/NGCS.Web.Secured.LE/…), the same login as the old one (owner 2026-11-28:
// "collect all what is possible on the old site and then switch to the new site UI", one tab). It asks the site's own
// data service for a paper's pages with the page's login — the old interface refuses the file download (403) — turns
// the page pictures into one PDF (pdf_pages.js) and hands it to background.js. It never touches the login.
(() => {
  const API = '/NGCS.Site.WebApi';
  const ready = () => /\/NGCS\.Web\.Secured\.LE\//i.test(location.pathname);

  async function getJson(path) {
    const res = await fetch(API + path, { credentials: 'include', headers: { accept: 'application/json' } });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw Object.assign(new Error(`the site answered ${res.status}${t ? ': ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : ''}`), { status: res.status, bodyLength: t.length });
    }
    return res.json();
  }
  // "data:image/.png;base64,…" (the site's odd mime) → a JPEG picture + its size
  async function toJpeg(dataUrl) {
    const b64 = String(dataUrl).replace(/^data:[^,]*,/, '');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes]));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, bmp.width, bmp.height);
    ctx.drawImage(bmp, 0, 0);
    const out = await c.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
    return { jpeg: new Uint8Array(await out.arrayBuffer()), width: bmp.width, height: bmp.height };
  }
  // The answer of 2026-11-16 was { totalPagesInDocument, pageDetailsList: [{ pageNumber, imageAsBase64 }] }. On 2026-11-29 every
  // paper came back as "no pages" although the interface itself asked the same address with the same ids, so the reading is
  // loose now: the pages are the first array whose items carry a picture, the total is any count field, and a reply that
  // still gives no page is described in the failure reason (keys and small values) so the run record shows what came back.
  const isPic = (v) => typeof v === 'string' && /^data:image|^[A-Za-z0-9+/=]{200,}$/.test(v.slice(0, 300));
  const picOf = (item) => { for (const [k, v] of Object.entries(item || {})) if (isPic(v) && /image|base64|page|data/i.test(k)) return v; return ''; };
  const pagesOf = (r) => {
    if (Array.isArray(r)) return r.some((x) => picOf(x)) ? r : [];
    for (const v of Object.values(r || {})) if (Array.isArray(v) && v.some((x) => picOf(x))) return v;
    for (const v of Object.values(r || {})) if (v && typeof v === 'object' && !Array.isArray(v)) { const inner = pagesOf(v); if (inner.length) return inner; }
    return [];
  };
  const totalOf = (r) => {
    if (!r || typeof r !== 'object') return 0;
    if (Number(r.totalPagesInDocument) > 0) return Number(r.totalPagesInDocument);
    for (const [k, v] of Object.entries(r)) if (/total|count|pages/i.test(k) && Number(v) > 0) return Number(v);
    for (const v of Object.values(r)) if (v && typeof v === 'object' && !Array.isArray(v)) { const t = totalOf(v); if (t) return t; }
    return 0;
  };
  const numOf = (p, i) => Number(p?.pageNumber ?? p?.page ?? p?.PageNumber ?? p?.index) || i + 1;
  const shape = (r) => {   // a short, picture-free picture of the answer for the failure reason
    const seen = (v) => Array.isArray(v) ? `[${v.length}]` : v && typeof v === 'object' ? `{${Object.keys(v).slice(0, 8).join(',')}}` : typeof v === 'string' ? JSON.stringify(v.slice(0, 30)) : String(v);
    if (Array.isArray(r)) return `array[${r.length}]` + (r[0] ? ' of ' + seen(r[0]) : '');
    if (!r || typeof r !== 'object') return seen(r);
    return '{' + Object.entries(r).slice(0, 8).map(([k, v]) => `${k}:${seen(v)}`).join(' ') + '}';
  };
  async function paper({ documentId, caseId }) {
    const q = (a, b) => `/documents?documentId=${Number(documentId)}&startPage=${a}&endPage=${b}&caseId=${Number(caseId)}`;
    const first = await getJson(q(1, 1));
    const list = pagesOf(first).map((p, i) => ({ pageNumber: numOf(p, i), pic: picOf(p) }));
    const total = Math.max(totalOf(first), list.length);
    if (!total || !list.length) return { ok: false, error: ('no pages on the new site: ' + shape(first)).slice(0, 160) };
    const have = new Set(list.map((p) => p.pageNumber));
    for (let a = 2; a <= total; a += 10) {   // on 2026-11-16 the site sent every page in the first answer; this asks for what is missing
      const end = Math.min(a + 9, total);
      let missing = false; for (let k = a; k <= end; k++) if (!have.has(k)) missing = true;
      if (!missing) continue;
      const more = await getJson(q(a, end));
      pagesOf(more).forEach((p, i) => { const n = numOf(p, a - 1 + i); if (!have.has(n)) { list.push({ pageNumber: n, pic: picOf(p) }); have.add(n); } });
    }
    list.sort((x, y) => x.pageNumber - y.pageNumber);
    const pages = [];
    for (const p of list) if (p.pic) pages.push(await toJpeg(p.pic));
    if (!pages.length) return { ok: false, error: 'the pages came without pictures' };
    const pdf = self.joyaPdfFromJpegPages(pages);
    let s = ''; for (let i = 0; i < pdf.length; i += 0x8000) s += String.fromCharCode.apply(null, pdf.subarray(i, i + 0x8000));
    return { ok: true, b64: btoa(s), pages: pages.length, total };
  }

  // Open the case the way the interface does: its own lists (details, decisions, motions, hearings and their papers).
  // Found 2026-11-29: the page service gives a paper's pages only after its case was opened like this in the session —
  // the run served the 6 papers of the one case the owner had opened by hand and none of the other cases'. The answer
  // also says which document ids the new interface lists for the case; a paper not among them has no pages there.
  const idsIn = (v, out) => {
    if (Array.isArray(v)) v.forEach((x) => idsIn(x, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (/document.?id/i.test(k) && Number(x) > 0) out.add(Number(x)); else if (x && typeof x === 'object') idsIn(x, out); }
    return out;
  };
  // The same lists as a paper list in the old interface's row shape (2026-11-30: an insolvency case — חדל"ת, פר"ק — has no
  // "תיק נייר" folder in the old interface at all; here its papers are listed in full, 482 for 5162-07-22, with pages).
  const stamp = (s) => {   // "2022-07-05T10:12:15.86" | "01/07/2027 00:00:00" → "dd/mm/yyyy hh:mm:ss"
    const iso = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d))?/.exec(String(s || ''));
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]} ${iso[4] || '00'}:${iso[5] || '00'}:${iso[6] || '00'}`;
    const il = /^(\d\d\/\d\d\/\d{4})(?: (\d\d:\d\d(?::\d\d)?))?/.exec(String(s || ''));
    return il ? `${il[1]} ${il[2] ? il[2].padEnd(8, ':00').slice(0, 8) : '00:00:00'}` : '';
  };
  const rowsIn = (list, kind) => (Array.isArray(list) ? list : []).filter((x) => Number(x?.documentID) > 0).map((x) => ({
    DocumentID: Number(x.documentID),
    DocumentType: kind === 'sitting' ? 'פרוטוקול' : x.documentTypeName || x.decisionTypeName || kind,
    DocumentDesc: kind === 'sitting' ? String(x.sittingTypeName || '') : x.motionTypeName ? `${x.motionTypeName}${x.motionNumber ? ' ' + x.motionNumber : ''}` : '',
    PresentationDate: stamp(x.presentationDate || x.decisionSignatureDate || x.sittingDate),
    CasePartyDisplayName: '',
    attachmentOf: 0,
  }));
  // The court's own hearing list (owner 2026-12-13: "it is crucial to be accurate about when and where discussions are going to
  // take place"): the two Sittings lists (past, future) as { date dd/mm/yyyy, time, type, status, judge, hall, isFuture, documentID }.
  // The row's real field names, confirmed on the first 1.5.x run (2026-12-24): sittingDate "13/01/2027 00:00:00", sittingTime "11:00",
  // sittingTypeName "קדם משפט " (sittingTypeToolTip = a long explanation of the kind), sittingActivityStatusName "נקבע"
  // (sittingActivityStatusID = a number — the first reading took it for the status), judgeName, sittingAddress "רח' … היכל המשפט,
  // חיפה" (there is no hall field), isVCMeeting + vcMeetingLink (a Zoom link), courtName, postponedDate / rejectionDate (empty
  // strings when none), documentID (the protocol; 0 when none), sittingID. Unknown shapes still fall back to a name's meaning,
  // never to a field whose name ends with "ID"; the row's short scalar fields travel along as `raw` so a run shows what the site sent.
  const pick = (row, re, skip = /id$/i) => { for (const [k, v] of Object.entries(row || {})) if (re.test(k) && !skip.test(k) && (typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim(); return ''; };
  const field = (row, names, re) => { for (const n of names) { const v = row?.[n]; if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim(); } return re ? pick(row, re) : ''; };
  const hhmm = (s) => { const m = /(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
  const sittingOf = (x, isFuture) => {
    const when = field(x, ['sittingDate'], /sitting.*date|^date$/i) || pick(x, /date/i);
    const stamp1 = stamp(when);   // "dd/mm/yyyy hh:mm:ss"
    if (!stamp1) return null;
    const timeField = field(x, ['sittingTime'], /sittingHour|startTime|^time$|^hour$/i);
    const timeOfDate = stamp1.slice(11, 16) !== '00:00' ? stamp1.slice(11, 16) : '';
    const raw = {}; for (const [k, v] of Object.entries(x)) if ((typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && String(v).length <= 80) raw[k] = v;
    const link = /^https?:\/\//.test(String(x.vcMeetingLink || '').trim()) ? String(x.vcMeetingLink).trim() : '';
    const postponed = stamp(field(x, ['postponedDate']));
    return {
      date: stamp1.slice(0, 10), time: hhmm(timeField) || timeOfDate,
      type: field(x, ['sittingTypeName', 'sittingType', 'typeName'], /sittingType(?!ToolTip)|typeName/i),
      typeNote: field(x, ['sittingTypeToolTip']),
      status: field(x, ['sittingActivityStatusName', 'sittingStatusName', 'statusName'], /statusName|sittingStatus|status/i),
      judge: field(x, ['judgeName'], /judge/i),
      hall: field(x, ['sittingAddress', 'hallName', 'courtRoom'], /hall|courtRoom|room|address/i) || (x.isVCMeeting ? 'היוועדות חזותית' : ''),
      court: field(x, ['courtName']),
      ...(link ? { link } : {}), ...(postponed ? { postponed: postponed.slice(0, 10) } : {}),
      isFuture, ...(Number(x.documentID) > 0 ? { documentID: Number(x.documentID) } : {}), raw,
    };
  };
  const halfOf = (p) => (/isFutureSittings=true/.test(p) ? 'future' : /isFutureSittings=false/.test(p) ? 'past' : '');
  const listIn = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v).find((x) => Array.isArray(x)) || [] : []);
  async function openCase({ caseId, sittingsOnly = false }) {
    const c = `/Cases/${Number(caseId)}`;
    const all = [`${c}/Details`, `${c}/Decisions`, `${c}/Motions`, `${c}/Sittings?isFutureSittings=false`, `${c}/Sittings?isFutureSittings=true`,
      `${c}/Documents?case`, `${c}/Decisions/Documents?Decisions`, `${c}/Motions/Documents?Motions`, `${c}/Sittings/Documents?Sittings`];
    const paths = sittingsOnly ? all.filter((p) => /Details|Sittings\?/.test(p)) : all;   // the calendar phase needs only the hearing lists
    const kinds = { Details: '', Decisions: 'החלטה', Motions: '', Sittings: 'sitting', Documents: 'מסמך' };
    const ids = new Set(); const errors = []; const rows = new Map(); const sittings = []; let details = null; const failedHalves = []; let noFuture = false;
    // The site's server fails on an EMPTY future list: `Sittings?isFutureSittings=true` answers 500 with an empty body for every case that
    // has no hearing ahead, and 200 for every case that has one (checked on 2026-12-24 over the 12 cases of one login, open and closed;
    // the site's own page shows "טרם נקבע דיון חדש" for them). That answer, given twice, is read as "no future hearing" — a 500 with a
    // body, or on the past list, is still a failure.
    const emptyFuture = (e) => e && e.status === 500 && !e.bodyLength;
    for (const path of paths) {
      try {
        let list;
        try { list = await getJson(path); } catch (e) {
          if (halfOf(path) !== 'future' || !emptyFuture(e)) throw e;
          await new Promise((r) => setTimeout(r, 1500));
          try { list = await getJson(path); } catch (e2) { if (!emptyFuture(e2)) throw e2; list = []; noFuture = true; }
        }
        idsIn(list, ids);
        const tail = path.slice(c.length + 1);
        const kind = kinds[tail.split('?')[0].split('/').pop()] ?? 'מסמך';
        if (kind) for (const row of rowsIn(list, kind)) if (!rows.has(row.DocumentID)) rows.set(row.DocumentID, row);
        if (/^Sittings\?/.test(tail)) for (const x of listIn(list)) { const s = sittingOf(x, /true/.test(tail)); if (s) sittings.push(s); }
        if (tail === 'Details' && list && typeof list === 'object') details = { status: pick(list, /caseStatusName|statusName|status/i), judges: pick(list, /judge/i), raw: Object.fromEntries(Object.entries(list).filter(([, v]) => (typeof v === 'string' || typeof v === 'number') && String(v).length <= 80)) };
      } catch (e) {
        const half = halfOf(path);
        if (half) failedHalves.push(half);
        errors.push((half ? `Sittings(${half})` : path.slice(c.length + 1).split('?')[0]) + ': ' + String(e.message || e).slice(0, half ? 120 : 60));
      }
    }
    // Both hearing lists answered → sittingsOk (an empty list is then a real "no hearings"). The site answers 500 to ONE of the two
    // lists of some cases, the same cases on every run (2026-12-22..24: two labour cases, two insolvency cases): then the half that
    // answered is still handed over as `sittingsHalf`, and the archive refreshes that half only, keeping what it knew of the other.
    const sittingsOk = paths.some(halfOf) && !failedHalves.length;
    const sittingsHalf = failedHalves.length === 1 ? (failedHalves[0] === 'past' ? 'future' : 'past') : '';
    return { ok: errors.length < paths.length, ids: [...ids], rows: [...rows.values()], sittings, sittingsOk, sittingsHalf, noFuture, details, errors };
  }

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.cmd === 'whereNew') { reply({ ready: ready(), path: location.pathname, title: document.title }); return false; }
    if (m?.cmd === 'openCase') { openCase(m).then(reply, (e) => reply({ ok: false, ids: [], errors: [String(e.message || e).slice(0, 160)] })); return true; }
    if (m?.cmd !== 'paper') return false;
    paper(m).then(reply, (e) => reply({ ok: false, error: String(e.message || e).slice(0, 160) }));
    return true;
  });
})();
