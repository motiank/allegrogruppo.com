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
  async function paper({ documentId, caseId }) {
    const q = (a, b) => `/documents?documentId=${Number(documentId)}&startPage=${a}&endPage=${b}&caseId=${Number(caseId)}`;
    const first = await getJson(q(1, 1));
    const total = Number(first?.totalPagesInDocument) || 0;
    const list = [...(first?.pageDetailsList || [])];
    if (!total || !list.length) return { ok: false, error: 'no pages on the new site' };
    const have = new Set(list.map((p) => p.pageNumber));
    for (let a = 2; a <= total; a += 10) {   // so far the site sent every page in the first answer; this asks for what is missing
      const end = Math.min(a + 9, total);
      let missing = false; for (let k = a; k <= end; k++) if (!have.has(k)) missing = true;
      if (!missing) continue;
      const more = await getJson(q(a, end));
      for (const p of more?.pageDetailsList || []) if (!have.has(p.pageNumber)) { list.push(p); have.add(p.pageNumber); }
    }
    list.sort((x, y) => x.pageNumber - y.pageNumber);
    const pages = [];
    for (const p of list) if (p.imageAsBase64) pages.push(await toJpeg(p.imageAsBase64));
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
