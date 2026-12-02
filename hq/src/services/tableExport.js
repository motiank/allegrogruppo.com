// The Excel file and the Google Sheet of ONE table as the page shows it (owner 2026-12-02: "small icons on top of every
// table — copy, xl: download an Excel file, google sheet: create a sheet in Drive on click and open it in a new tab").
// The browser (shared/tableTools.js) sends { title, columns, rows (texts), totals }; shared/tableExport.js turns the
// texts into numbers and dates; sheets.js writes the workbook (the same look as Joya's other files) and uploads it to
// the owner's Drive folder with the invoice agent's login. Nothing is stored in Joya. Routes POST /joya/tables/xlsx and
// /joya/tables/sheet (routes.js), any logged-in user.

import { tabOf } from '../../../shared/tableExport.js';
import { workbookFromTabs, uploadWorkbook, fileNameOf, sheetsUnavailable } from './sheets.js';
import { err } from '../db.js';

const MAX_ROWS = 20000;
const MAX_COLS = 60;

/** Checks the body of a tables request → the tab. Throws BAD_REQUEST on a shape that is not a table. */
export function tableOfBody(body) {
  const b = body || {};
  if (!Array.isArray(b.columns) || !Array.isArray(b.rows)) throw err('BAD_REQUEST', 'columns and rows (arrays) are required');
  if (!b.columns.length || b.columns.length > MAX_COLS) throw err('BAD_REQUEST', `1–${MAX_COLS} columns`);
  if (b.rows.length > MAX_ROWS) throw err('BAD_REQUEST', `up to ${MAX_ROWS} rows`);
  if (b.rows.some((r) => !Array.isArray(r))) throw err('BAD_REQUEST', 'every row is an array of cell texts');
  const title = String(b.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { title, tab: tabOf({ title, columns: b.columns.map((c) => String(c ?? '')), rows: b.rows.map((r) => r.map((c) => String(c ?? ''))), totals: Array.isArray(b.totals) ? b.totals.map(Boolean) : null }) };
}

/** The workbook of one table → { buffer, fileName, rows }. */
export async function tableWorkbook(body, { user = null, lang = 'he' } = {}) {
  const { title, tab } = tableOfBody(body);
  const about = [['טבלה', title || tab.name], ['שורות', tab.rows.length], ['הופק', new Date().toISOString()], ...(user ? [['משתמש', user]] : [])];
  const { buffer, rows } = await workbookFromTabs([tab], { he: lang !== 'en', about });
  const safe = (title || tab.name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'table';
  return { buffer, fileName: `${safe}.xlsx`, rows };
}

/** The table as a new Google Sheet in the Drive folder → { url, name, id, rows }. FILE_UNAVAILABLE when Drive is not set up. */
export async function tableSheet(body, opts = {}) {
  const why = sheetsUnavailable();
  if (why) throw err('FILE_UNAVAILABLE', why);
  const { title, tab } = tableOfBody(body);
  const { buffer, rows } = await tableWorkbook(body, opts);
  const sheet = await uploadWorkbook(fileNameOf(title || tab.name, null), buffer);
  return { url: sheet.url, name: sheet.name, id: sheet.id, rows };
}
