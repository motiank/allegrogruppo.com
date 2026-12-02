// Tests of the table icons' server side (shared/tableExport.js, hq/src/services/tableExport.js tableOfBody): the shown
// cells become numbers and dates, the tab is what sheets.js writes. No DB, no Drive.
//   node --test hq/test/test_table_export.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellValue, tabOf, tabName } from '../../shared/tableExport.js';
import { tableOfBody } from '../src/services/tableExport.js';

test('cellValue: numbers as shown, negatives in brackets, currency signs; days in three shapes; dashes empty; words stay', () => {
  assert.equal(cellValue('30,295.27'), 30295.27);
  assert.equal(cellValue('-1,234'), -1234);
  assert.equal(cellValue('(123.5)'), -123.5);
  assert.equal(cellValue('₪ 1,200'), 1200);
  assert.equal(cellValue('1,200 ₪'), 1200);
  assert.equal(cellValue('713'), 713);
  assert.equal(cellValue('12,34'), '12,34'); // not a number
  assert.equal(cellValue('3.6.25').toISOString(), '2025-06-03T00:00:00.000Z');
  assert.equal(cellValue('03/06/2025').toISOString(), '2025-06-03T00:00:00.000Z');
  assert.equal(cellValue('2026-12-02').toISOString(), '2026-12-02T00:00:00.000Z');
  assert.equal(cellValue('31.2.26'), '31.2.26'); // not a day
  assert.equal(cellValue('—'), '');
  assert.equal(cellValue(' '), '');
  assert.equal(cellValue('שיק 345 ✓ נפרע 3.7.25'), 'שיק 345 ✓ נפרע 3.7.25');
  assert.equal(cellValue('12%'), '12%');
});

test('tabOf: unique column names, padded / cut rows, parsed values, total rows styled', () => {
  const tab = tabOf({ title: 'סעיף 1: בספרים שלנו', columns: ['תאריך', 'סכום', 'סכום', ''], rows: [['3.6.25', '30,295.27', '1', 'a', 'extra'], ['סה"כ', '30,295.27']], totals: [false, true] });
  assert.deepEqual(tab.columns, ['תאריך', 'סכום', 'סכום (2)', 'עמודה 4']);
  assert.equal(tab.name, 'סעיף 1 בספרים שלנו');
  assert.equal(tab.rows.length, 2);
  assert.equal(tab.rows[0]['סכום'], 30295.27);
  assert.equal(tab.rows[0]['תאריך'].toISOString(), '2025-06-03T00:00:00.000Z');
  assert.equal(tab.rows[0]['עמודה 4'], 'a');
  assert.equal('extra' in tab.rows[0], false);
  assert.equal(tab.rows[1]['סכום (2)'], '');
  assert.equal(tab.rows[1]._style, 'grand');
  assert.equal(tab.rows[0]._style, undefined);
});

test('tabName: Excel-safe, 31 characters, never empty', () => {
  assert.equal(tabName('a/b:c*d?e[f]'), 'a b c d e f');
  assert.equal(tabName('x'.repeat(40)).length, 31);
  assert.equal(tabName(''), 'טבלה');
});

test('tableOfBody: the request shape is checked', () => {
  assert.throws(() => tableOfBody({}), /columns and rows/);
  assert.throws(() => tableOfBody({ columns: [], rows: [] }), /columns/);
  assert.throws(() => tableOfBody({ columns: ['a'], rows: ['x'] }), /array of cell texts/);
  const { title, tab } = tableOfBody({ title: '  דוח   בנק ', columns: ['a'], rows: [[1], [null]] });
  assert.equal(title, 'דוח בנק');
  assert.deepEqual(tab.rows.map((r) => r.a), [1, '']);
});
