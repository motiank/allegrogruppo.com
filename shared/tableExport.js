// A table as the page shows it → a worksheet tab (pure; the server side of the table icons, owner 2026-12-02: "small icons
// on top of every table — copy the HTML with the style embedded for an email, download an Excel file, create a Google
// Sheet in Drive and open it"). The browser sends the cells as TEXT (what the user sees: "30,295.27", "3.6.25", "✓ נפרע
// 3.7.25"); here a number becomes a number and a day becomes a date, so Excel can sum and sort. Used by Joya's
// POST /joya/tables/xlsx and /sheet (hq/src/services/tableExport.js); tests hq/test/test_table_export.mjs.

const clean = (s) => String(s ?? '').replace(/‏|‎/g, '').replace(/\s+/g, ' ').trim();

/**
 * The value of one shown cell: a number for "1,234.5", "-12", "(12)" (negative), "₪ 1,200", "1,200 ₪"; a Date (UTC midnight)
 * for "3.6.25", "03/06/2025", "2026-12-02"; "" for "—" / "–" / ""; else the text itself.
 */
export function cellValue(text) {
  const s = clean(text);
  if (s === '' || s === '—' || s === '–' || s === '-') return '';
  const n = s.replace(/[₪$€\s]/g, '').replace(/^\((.+)\)$/, '-$1');
  if (/^[-+]?\d{1,3}(,\d{3})*(\.\d+)?$/.test(n) || /^[-+]?\d+(\.\d+)?$/.test(n)) {
    const v = Number(n.replace(/,/g, ''));
    if (Number.isFinite(v)) return v;
  }
  let m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1])));
    if (d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[1])) return d;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return s;
}

/**
 * The tab of one shown table: { name, columns, rows } for sheets.js workbookFromTabs — columns = the header labels made
 * unique ("סכום", "סכום (2)"; an empty label = "עמודה N"), rows = objects by column with parsed values; a row flagged
 * `total` gets `_style: 'grand'` (bold, shaded). Rows longer than the header are cut, shorter ones padded.
 * @param {{ title?: string, columns: string[], rows: string[][], totals?: boolean[] }} table
 */
export function tabOf({ title, columns, rows, totals } = {}) {
  const seen = new Map();
  const cols = (columns || []).map((c, i) => {
    const base = clean(c) || `עמודה ${i + 1}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
  const out = (rows || []).map((r, i) => {
    const o = {};
    cols.forEach((k, j) => { o[k] = cellValue(r?.[j]); });
    if (totals?.[i]) o._style = 'grand';
    return o;
  });
  return { name: tabName(title), columns: cols, rows: out };
}

/** A worksheet name Excel accepts: no []:*?/\, 31 characters at most, never empty. */
export function tabName(title) {
  const s = clean(title).replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim();
  return s || 'טבלה';
}
