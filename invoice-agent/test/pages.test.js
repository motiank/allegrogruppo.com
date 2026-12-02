import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { cutPages, numberInText, pageCount, resolvePart, tools } from '../src/pages.js';

/** A PDF with one invoice per page, the number printed as text (so pdftotext reads it). */
async function bundle(numbers, rotation = 0) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of numbers) {
    const page = doc.addPage([595, 842]);
    page.drawText(`TAX INVOICE No. ${n}\nTotal 1,170.00 ILS\nThank you for your business, see you next month`, { x: 50, y: 700, size: 18, font, lineHeight: 24 });
    if (rotation) page.setRotation((await import('pdf-lib')).degrees(rotation));
  }
  return Buffer.from(await doc.save());
}
const pdfFile = (bytes) => ({ id: 'f1', name: 'scan.pdf', kind: 'pdf', ext: 'pdf', mimeType: 'application/pdf', bytes });

test('the invoice number is found in a page text, not inside a longer number', () => {
  assert.ok(numberInText('חשבונית מס מס׳: 20558 תאריך', '20558'));
  assert.ok(numberInText('No. 0048213', '48213'));
  assert.ok(numberInText('number 20 558 total', '20558'));
  assert.ok(numberInText('חשבונית מס זיכוי מספר: 03/002901', '03-002901'));
  assert.ok(!numberInText('12/05/2026', '505'));
  assert.ok(!numberInText('ח.פ. 515679546', '679'));
  assert.ok(!numberInText('', '20558'));
  assert.ok(!numberInText('12', '12'));
  assert.ok(numberInText('קבלה 0043 מיום', '0043'));
  assert.ok(numberInText('Invoice 1266001426 date', 'SI266001426')); // OCR read the S as 1
  assert.ok(!numberInText('Invoice 991266001426 date', 'SI266001426'));
  assert.ok(!numberInText('סכום 43 ש"ח', '0043'));
});
test('cutPages keeps the whole file untouched when nothing changes, else writes only the chosen pages', async () => {
  const bytes = await bundle(['1001', '1002', '1003']);
  assert.equal(await cutPages(bytes, [], 0), bytes);
  assert.equal(await cutPages(bytes, [1, 2, 3], 0), bytes);
  const two = await cutPages(bytes, [2], 0);
  assert.equal(await pageCount(two), 1);
  const turned = await cutPages(bytes, [], 180);
  assert.equal(await pageCount(turned), 3);
  const doc = await PDFDocument.load(turned);
  assert.equal(doc.getPage(0).getRotation().angle, 180);
});
test('a one-page file is the invoice itself', async () => {
  const bytes = await bundle(['777']);
  const r = await resolvePart(pdfFile(bytes), { number: '777', pages: [1], rotation: 0 }, {});
  assert.deepEqual(r.pages, [1]); assert.equal(r.page_count, 1); assert.equal(r.bytes, bytes);
});
test('a broken PDF is kept whole, unverified', async () => {
  const r = await resolvePart(pdfFile(Buffer.from('%PDF-1.4\nfake')), { number: '1', pages: [1], rotation: 0 }, {});
  assert.equal(r.pages, null); assert.equal(r.check, 'unverified'); assert.equal(r.bytes.toString(), '%PDF-1.4\nfake');
});
test('a bundle: each invoice gets its own page, checked by the number in the text', { skip: !(await tools()).pdftotext && 'pdftotext not installed' }, async () => {
  const bytes = await bundle(['1001', '1002', '1003']);
  const cache = {};
  const a = await resolvePart(pdfFile(bytes), { number: '1002', pages: [2], rotation: 0 }, cache);
  assert.deepEqual(a.pages, [2]); assert.equal(a.check, 'text'); assert.equal(await pageCount(a.bytes), 1); assert.equal(a.page_count, 3);
  // the model named the wrong page: the page that really holds the number wins
  const b = await resolvePart(pdfFile(bytes), { number: '1003', pages: [1], rotation: 0 }, cache);
  assert.deepEqual(b.pages, [3]); assert.equal(b.check, 'text');
  // no pages given at all
  const c = await resolvePart(pdfFile(bytes), { number: '1001', pages: [], rotation: 0 }, cache);
  assert.deepEqual(c.pages, [1]);
  // a number that is on no page, and the model's page shows another invoice: the whole file stays, marked
  const d = await resolvePart(pdfFile(bytes), { number: '9999', pages: [2], rotation: 0 }, cache, { others: ['1001', '1002', '1003'] });
  assert.equal(d.pages, null); assert.equal(d.check, 'unverified'); assert.equal(await pageCount(d.bytes), 3);
  // a number that is on no page (OCR misread it) but nothing speaks against the model's page: taken, marked model
  const e = await resolvePart(pdfFile(bytes), { number: '9999', pages: [2], rotation: 0 }, cache, { others: ['1001', '1003'] });
  assert.deepEqual(e.pages, [2]); assert.equal(e.check, 'model');
});
test('a text page takes the model\'s rotation (the text layer does not show the direction)', { skip: !(await tools()).pdftotext && 'pdftotext not installed' }, async () => {
  const bytes = await bundle(['1001', '1002']);
  const r = await resolvePart(pdfFile(bytes), { number: '1002', pages: [2], rotation: 180 }, {});
  assert.equal(r.rotation, 180);
  assert.equal((await PDFDocument.load(r.bytes)).getPage(0).getRotation().angle, 180);
});
