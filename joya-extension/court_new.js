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
      throw new Error(`the site answered ${res.status}${t ? ': ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : ''}`);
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

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.cmd === 'whereNew') { reply({ ready: ready(), path: location.pathname, title: document.title }); return false; }
    if (m?.cmd !== 'paper') return false;
    paper(m).then(reply, (e) => reply({ ok: false, error: String(e.message || e).slice(0, 160) }));
    return true;
  });
})();
