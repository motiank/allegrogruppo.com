// The small icons on top of a table (owner 2026-12-02: "copy — the HTML of the table with the style embedded, so I can paste
// it in an email; xl — download an Excel file; google sheet — create a sheet in Drive on click and open it in a new tab").
// Browser code, ONE self-contained function with no imports, so that it can be inlined into a served HTML page with
// `${tableTools.toString()}` (the bank reconciliation report, shared/bankReconHtml.js) and used from React (Joya's
// hq/client/TableTools.js, ui.js DataTable) alike. It reads the table AS SHOWN: the header labels (a `data-label` on a
// th wins over its text — a header with a filter widget), the cells' text (a `data-f` on a td wins), colSpan padded.
//
//   var T = tableTools();
//   T.copy(table, { title })                       → the clipboard gets text/html (inline styles) + text/plain (tab separated)
//   T.downloadXlsx(table, { api, title })           → POST <api>/xlsx { title, columns, rows, totals } → the file downloads
//   T.openSheet(table, { api, title })              → a new tab opens, POST <api>/sheet → the tab goes to the sheet's link
//   T.mount(table, opts) / T.mountAll(root, opts)   → the icon bar before the table(s) (for plain HTML pages)
//   T.dataOf(table), T.htmlOf(table, opts), T.titleOf(table)
// opts.api = Joya's "/api/joya/tables" (the Excel and sheet icons appear only with it); opts.labels = the tooltips;
// opts.title = the table's title (else the nearest heading before it); opts.onMessage(text) = a short status word.

export function tableTools() {
  var ICON = {
    copy: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    xlsx: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2v8M4.8 7 8 10.2 11.2 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.5 11.5v1A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5v-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
    sheet: '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 6h12M2 10h12M6.5 2v12" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  };
  var LABELS = { copy: 'העתקה לדוא"ל (HTML עם העיצוב)', xlsx: 'הורדה לאקסל', sheet: 'גיליון Google בדרייב (נפתח בלשונית חדשה)', copied: 'הועתק', making: 'יוצר…', failed: 'לא הצליח' };
  var CSS = '.jt-bar{display:flex;gap:2px;align-items:center;margin:6px 0 2px;font:12px Arial,sans-serif;color:#666}' +
    '.jt-bar button{all:unset;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:4px;color:#777;line-height:0}' +
    '.jt-bar button:hover{background:#eee;color:#222}.jt-bar button:focus-visible{outline:2px solid #4a90d9}.jt-bar .jt-msg{margin:0 6px;color:#2a7;font-size:11px}.jt-bar .jt-msg.bad{color:#c00}' +
    '@media print{.jt-bar{display:none}}';

  function text(s) { return String(s == null ? '' : s).replace(/[‏‎]/g, '').replace(/\s+/g, ' ').trim(); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var NOISE = 'button, input, select, textarea, svg, img, [data-nocopy]';
  // the words of an element without its widgets
  function cellText(el) {
    if (el.hasAttribute('data-f')) return text(el.getAttribute('data-f'));
    var c = el.cloneNode(true);
    var junk = c.querySelectorAll(NOISE);
    for (var i = 0; i < junk.length; i++) junk[i].parentNode.removeChild(junk[i]);
    return text(c.textContent);
  }
  // a header's label: data-label, else its words without the filter arrow and a "(n)" count
  function headText(th) {
    if (th.hasAttribute('data-label')) return text(th.getAttribute('data-label'));
    return cellText(th).replace(/\s*[▾▴▼▲⌄]\s*$/, '').replace(/\s*\(\d[\d,]*\)\s*$/, '').trim();
  }
  function rowsOf(sections) {
    var out = [];
    for (var s = 0; s < sections.length; s++) {
      var trs = sections[s].rows;
      for (var i = 0; i < trs.length; i++) {
        var tr = trs[i];
        if (tr.hasAttribute('data-nocopy') || tr.offsetParent === null && tr.style.display === 'none') continue;
        var cells = [];
        var total = /(^| )total( |$)/.test(tr.className) || tr.parentNode.tagName === 'TFOOT';
        for (var j = 0; j < tr.cells.length; j++) {
          var td = tr.cells[j];
          cells.push(cellText(td));
          for (var k = 1; k < (td.colSpan || 1); k++) cells.push('');
        }
        out.push({ cells: cells, total: total });
      }
    }
    return out;
  }
  /** { title, columns, rows (text[][]), totals (boolean[]) } of a table as shown. */
  function dataOf(table, opts) {
    var head = table.tHead && table.tHead.rows.length ? table.tHead.rows[table.tHead.rows.length - 1] : null;
    var columns = [];
    if (head) for (var j = 0; j < head.cells.length; j++) { columns.push(headText(head.cells[j])); for (var k = 1; k < (head.cells[j].colSpan || 1); k++) columns.push(''); }
    var body = rowsOf([].concat(Array.prototype.slice.call(table.tBodies), table.tFoot ? [table.tFoot] : []));
    if (!head && body.length) { columns = body[0].cells; body = body.slice(1); }
    var width = columns.length;
    for (var r = 0; r < body.length; r++) width = Math.max(width, body[r].cells.length);
    while (columns.length < width) columns.push('');
    return { title: (opts && opts.title) || titleOf(table), columns: columns, rows: body.map(function (r) { return r.cells; }), totals: body.map(function (r) { return r.total; }) };
  }
  /** The nearest heading before the table (h1–h4 or a caption), cleaned of the arrow and the counts after "·". */
  function titleOf(table) {
    var cap = table.caption && text(table.caption.textContent);
    if (cap) return cap;
    var el = table;
    while (el && el !== document.body) {
      var p = el.previousElementSibling;
      while (p) {
        if (/^H[1-4]$/.test(p.tagName)) return headingText(p);
        if (p.querySelector) { var h = p.querySelector('h1,h2,h3,h4'); if (h) return headingText(h); }
        p = p.previousElementSibling;
      }
      el = el.parentElement;
    }
    return text(document.title) || 'טבלה';
  }
  function headingText(h) {
    var c = h.cloneNode(true);
    var junk = c.querySelectorAll(NOISE + ', .sub, .arrow, small');
    for (var i = 0; i < junk.length; i++) junk[i].parentNode.removeChild(junk[i]);
    return text(c.textContent).replace(/^[▾▴▼▲›»]\s*/, '');
  }

  // ── copy: the table with its computed styles written inline (an email client keeps no stylesheet) ──
  var TABLE_PROPS = ['border-collapse', 'font-family', 'font-size', 'color', 'background-color', 'direction'];
  var CELL_PROPS = ['border-top', 'border-right', 'border-bottom', 'border-left', 'padding', 'text-align', 'vertical-align', 'background-color', 'color', 'font-weight', 'font-size', 'font-family', 'white-space', 'direction'];
  var INLINE_PROPS = ['color', 'background-color', 'font-weight', 'font-size', 'border', 'border-radius', 'padding', 'text-decoration'];
  // The background an email client would paint is white, while Joya's screen is dark with light text (owner 2026-12-03: "the
  // copy has a problematic contrast — add the background; if it is transparent, use the screen's background"). So every cell
  // and the table itself get the color REALLY seen behind them: their own opaque background, a half-transparent one blended
  // over what lies below, down to the page's background, and white when even the page has none.
  function rgba(v) {
    var m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(v || '');
    if (!m) return v === 'transparent' || !v ? [0, 0, 0, 0] : null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function blend(top, under) { // a translucent color over an opaque one → the opaque result
    var t = rgba(top), u = rgba(under);
    if (!t) return under;
    if (!u) u = [255, 255, 255, 1];
    var a = t[3], c = function (i) { return Math.round(t[i] * a + u[i] * (1 - a)); };
    return 'rgb(' + c(0) + ', ' + c(1) + ', ' + c(2) + ')';
  }
  /** The color seen behind an element (opaque): its own background, translucent ones blended over the ancestors', the page's, else white. */
  function bgOf(el) {
    var layers = [], out = 'rgb(255, 255, 255)', e, i;
    for (e = el; e; e = e.parentElement) {
      var v = getComputedStyle(e).backgroundColor, c = rgba(v);
      if (c && c[3] >= 1) { out = v; break; }
      if (c && c[3] > 0) layers.push(v);
      if (!c && v) { out = v; break; } // a color in a shape we do not parse: take it as opaque
    }
    for (i = layers.length - 1; i >= 0; i--) out = blend(layers[i], out);
    return out;
  }
  /** Writes the computed values of `props` inline. `bg` 'seen' = the background is always the color seen behind (cells, table); 'own' = only the element's own, blended (badges). */
  function inline(src, dst, props, bg) {
    var cs = window.getComputedStyle(src);
    var out = '';
    for (var i = 0; i < props.length; i++) {
      var v = cs.getPropertyValue(props[i]);
      if (props[i] === 'background-color') {
        var c = rgba(v);
        if (bg === 'seen') v = bgOf(src);
        else if (!c || c[3] <= 0) continue;
        else if (c[3] < 1) v = blend(v, bgOf(src.parentElement));
      }
      if (!v || v === 'normal' && props[i] === 'font-weight') continue;
      out += props[i] + ':' + v + ';';
    }
    dst.setAttribute('style', out);
    dst.removeAttribute('class');
  }
  /** The table's HTML with inline styles, a title line above, wrapped for the clipboard. */
  function htmlOf(table, opts) {
    var title = (opts && opts.title) || titleOf(table);
    var clone = table.cloneNode(true);
    // walk both trees in step: the clone gets the live element's computed style
    var live = table.querySelectorAll('*'), copy = clone.querySelectorAll('*');
    inline(table, clone, TABLE_PROPS, 'seen');
    clone.setAttribute('dir', table.getAttribute('dir') || getComputedStyle(table).direction || 'rtl');
    clone.setAttribute('cellspacing', '0');
    clone.setAttribute('cellpadding', '0');
    for (var i = 0; i < live.length && i < copy.length; i++) {
      var tag = live[i].tagName;
      if (tag === 'TD' || tag === 'TH') inline(live[i], copy[i], CELL_PROPS, 'seen');
      else if (tag === 'SPAN' || tag === 'B' || tag === 'STRONG' || tag === 'EM' || tag === 'A') inline(live[i], copy[i], INLINE_PROPS, 'own');
      else if (tag === 'TR' || tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT' || tag === 'COLGROUP' || tag === 'COL') { copy[i].removeAttribute('class'); copy[i].removeAttribute('style'); }
    }
    // the widgets go; a header keeps only its label; hidden rows go
    var junk = clone.querySelectorAll(NOISE);
    for (var j = 0; j < junk.length; j++) junk[j].parentNode.removeChild(junk[j]);
    var ths = clone.querySelectorAll('th');
    var liveThs = table.querySelectorAll('th');
    for (var k = 0; k < ths.length; k++) ths[k].textContent = headText(liveThs[k] || ths[k]);
    var hidden = clone.querySelectorAll('tr[data-nocopy]');
    for (var m = 0; m < hidden.length; m++) hidden[m].parentNode.removeChild(hidden[m]);
    var tds = clone.querySelectorAll('td');
    for (var n = 0; n < tds.length; n++) { tds[n].removeAttribute('title'); tds[n].removeAttribute('data-f'); }
    var tcs = getComputedStyle(table);
    var font = tcs.fontFamily || 'Arial';
    var dir = clone.getAttribute('dir');
    // the wrapper and the title line take the table's own colors, so the title reads on the same background as the table
    var wrap = 'font-family:' + esc(font) + ';font-size:13px;color:' + esc(tcs.color || '#000') + ';background-color:' + esc(bgOf(table)) + ';padding:4px';
    return '<meta charset="utf-8"><div dir="' + esc(dir) + '" style="' + wrap + '">' +
      (title ? '<p style="font-weight:bold;margin:0 0 6px;color:' + esc(tcs.color || '#000') + '">' + esc(title) + '</p>' : '') + clone.outerHTML + '</div>';
  }
  function tsvOf(data) {
    var lines = [data.columns.join('\t')];
    for (var i = 0; i < data.rows.length; i++) lines.push(data.rows[i].join('\t'));
    return (data.title ? data.title + '\n' : '') + lines.join('\n');
  }
  function copy(table, opts) {
    opts = opts || {};
    var html = htmlOf(table, opts);
    var plain = tsvOf(dataOf(table, opts));
    if (navigator.clipboard && window.ClipboardItem) {
      return navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]);
    }
    // the old way: select a hidden copy and copy the selection (keeps the HTML in most browsers)
    return new Promise(function (resolve, reject) {
      var box = document.createElement('div');
      box.setAttribute('contenteditable', 'true');
      box.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      box.innerHTML = html;
      document.body.appendChild(box);
      var range = document.createRange();
      range.selectNodeContents(box);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      sel.removeAllRanges();
      document.body.removeChild(box);
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }

  // ── Excel and the Google Sheet: the server makes the file from the shown cells ──
  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (res) {
      if (!res.ok) return res.json().catch(function () { return {}; }).then(function (b) { throw new Error((b && b.error) || ('request failed (' + res.status + ')')); });
      return res;
    });
  }
  function fileName(res, title) {
    var cd = res.headers.get('content-disposition') || '';
    var m = cd.match(/filename\*=UTF-8''([^;]+)/i);
    if (m) try { return decodeURIComponent(m[1]); } catch (e) { /* fall through */ }
    m = cd.match(/filename="?([^";]+)"?/i);
    return m ? m[1] : (text(title) || 'table') + '.xlsx';
  }
  function downloadXlsx(table, opts) {
    opts = opts || {};
    var data = dataOf(table, opts);
    return post((opts.api || '/api/joya/tables') + '/xlsx', data).then(function (res) {
      var name = fileName(res, data.title);
      return res.blob().then(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 1000);
      });
    });
  }
  // the tab must open in the click itself (a tab opened after the answer comes back is a popup the browser blocks)
  function openSheet(table, opts) {
    opts = opts || {};
    var data = dataOf(table, opts);
    var win = window.open('', '_blank');
    if (win) { try { win.document.write('<title>Joya</title><p style="font:14px Arial;direction:rtl;margin:24px">' + esc((opts.labels || LABELS).making) + ' ' + esc(data.title || '') + '</p>'); } catch (e) { /* ignore */ } }
    return post((opts.api || '/api/joya/tables') + '/sheet', data).then(function (res) { return res.json(); }).then(function (out) {
      if (win) win.location.href = out.url; else window.open(out.url, '_blank');
      return out;
    }, function (e) {
      if (win) win.close();
      throw e;
    });
  }

  // ── the icon bar for plain HTML pages ──
  function ensureCss(doc) {
    doc = doc || document;
    if (doc.getElementById('jt-style')) return;
    var st = doc.createElement('style');
    st.id = 'jt-style';
    st.textContent = CSS;
    (doc.head || doc.body).appendChild(st);
  }
  function mount(table, opts) {
    opts = opts || {};
    if (!table || table.getAttribute('data-jt')) return null;
    table.setAttribute('data-jt', '1');
    ensureCss(table.ownerDocument);
    var labels = opts.labels || LABELS;
    var bar = document.createElement('div');
    bar.className = 'jt-bar';
    bar.setAttribute('data-nocopy', '1');
    var msg = document.createElement('span');
    msg.className = 'jt-msg';
    var say = function (t, bad) { msg.textContent = t || ''; msg.className = 'jt-msg' + (bad ? ' bad' : ''); if (t) setTimeout(function () { if (msg.textContent === t) msg.textContent = ''; }, 2500); };
    var add = function (kind, run) {
      var b = document.createElement('button');
      b.type = 'button';
      b.title = labels[kind];
      b.setAttribute('aria-label', labels[kind]);
      b.innerHTML = ICON[kind];
      b.onclick = function () {
        say(kind === 'copy' ? '' : labels.making);
        run().then(function () { say(kind === 'copy' ? labels.copied : ''); }, function (e) { say(labels.failed + (e && e.message ? ': ' + e.message : ''), true); });
      };
      bar.appendChild(b);
    };
    add('copy', function () { return copy(table, opts); });
    if (opts.api) {
      add('xlsx', function () { return downloadXlsx(table, opts); });
      add('sheet', function () { return openSheet(table, opts); });
    }
    bar.appendChild(msg);
    table.parentNode.insertBefore(bar, table);
    return bar;
  }
  function mountAll(root, opts) {
    if (!root) return 0;
    var tables = root.querySelectorAll('table');
    var n = 0;
    for (var i = 0; i < tables.length; i++) if (mount(tables[i], opts)) n++;
    return n;
  }
  return { ICON: ICON, LABELS: LABELS, CSS: CSS, dataOf: dataOf, titleOf: titleOf, htmlOf: htmlOf, copy: copy, downloadXlsx: downloadXlsx, openSheet: openSheet, mount: mount, mountAll: mountAll };
}
