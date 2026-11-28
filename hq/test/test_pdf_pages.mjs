// node --test test/test_pdf_pages.mjs — the PDF the extension builds from page pictures (joya-extension/pdf_pages.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../joya-extension/pdf_pages.js'), 'utf8');
vm.runInThisContext(src);
const build = globalThis.joyaPdfFromJpegPages;
const jpeg = (n) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: n }, (_, i) => i & 255), 0xff, 0xd9]);

test('two page pictures become a two-page A4 PDF whose cross-reference table points at every object', () => {
  const pdf = build([{ jpeg: jpeg(100), width: 977, height: 1265 }, { jpeg: jpeg(50), width: 1265, height: 977 }]);
  const text = Buffer.from(pdf).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.endsWith('%%EOF\n'));
  assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 2);
  assert.equal((text.match(/\/Filter \/DCTDecode/g) || []).length, 2);
  assert.ok(text.includes('/Count 2'));
  // the xref offsets land on "n 0 obj"
  const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(text.slice(startxref, startxref + 4), 'xref');
  const rows = text.slice(startxref).match(/^(\d{10}) 00000 n /gm);
  assert.equal(rows.length, 8); // catalog, pages, 2 × (page, image, content)
  rows.forEach((row, i) => assert.match(text.slice(Number(row.slice(0, 10)), Number(row.slice(0, 10)) + 12), new RegExp(`^${i + 1} 0 obj\\n`)));
  // the picture bytes are inside, whole
  const img = text.indexOf('stream\n', text.indexOf('/Length 106')) + 7;
  assert.deepEqual([...pdf.subarray(img, img + 4)], [0xff, 0xd8, 0xff, 0xe0]);
  // both pictures are scaled to fit the A4 width (the court's 977x1265 scan is wider than A4's shape), centred
  assert.match(text, /q 595\.28 0 0 770\.76 0\.00 35\.57 cm/);
  assert.match(text, /q 595\.28 0 0 459\.75 0\.00 191\.07 cm/);
});
