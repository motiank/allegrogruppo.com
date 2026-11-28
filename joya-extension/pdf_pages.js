// A PDF made of page pictures (one JPEG per page, A4, picture scaled to fit), with no library — for the papers the new
// נט המשפט interface gives as pictures. Shared by court_new.js (content script) and the tests (Node).
(function (g) {
  const A4 = { w: 595.28, h: 841.89 };
  function pdfFromJpegPages(pages) {
    // pages: [{ jpeg: Uint8Array, width, height }]
    const enc = new TextEncoder();
    const parts = []; let length = 0; const offsets = [];
    const push = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); length += u.length; };
    const obj = (n, body) => {
      offsets[n] = length; push(`${n} 0 obj\n`);
      if (typeof body === 'string') push(body); else { push(body.head); push(body.stream); push('\nendstream'); }
      push('\nendobj\n');
    };
    const count = pages.length; const total = 2 + count * 3;
    push('%PDF-1.4\n'); push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${count} >>`);
    pages.forEach((p, i) => {
      const pg = 3 + i * 3, im = pg + 1, ct = pg + 2;
      const s = Math.min(A4.w / p.width, A4.h / p.height); const w = p.width * s, h = p.height * s; const x = (A4.w - w) / 2, y = (A4.h - h) / 2;
      obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
      obj(im, { head: `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, stream: p.jpeg });
      const content = enc.encode(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`);
      obj(ct, { head: `<< /Length ${content.length} >>\nstream\n`, stream: content });
    });
    const xref = length;
    push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
    for (let n = 1; n <= total; n++) push(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
    push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(length); let o = 0; for (const u of parts) { out.set(u, o); o += u.length; }
    return out;
  }
  g.joyaPdfFromJpegPages = pdfFromJpegPages;
})(typeof self !== 'undefined' ? self : globalThis);
