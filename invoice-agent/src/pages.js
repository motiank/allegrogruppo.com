// The pages of an invoice file. One attachment often holds many invoices (a scan bundle of a whole month), and
// scanned pages are sometimes upside down. This module cuts the invoice's own pages out of the file, turns them
// upright, and checks that the invoice number is really printed on the pages that were chosen.
//
// Tools: pdf-lib (cut pages, set rotation — no re-rendering, the pages keep their quality), sharp (turn images),
// and, when installed, poppler's pdftotext / pdftoppm and tesseract (page text, OCR, orientation). Without poppler
// and tesseract the check cannot run and the invoice keeps the whole file, marked "unverified".
import { execFile } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { degrees, PDFDocument } from 'pdf-lib';

const run = promisify(execFile);
const ROTATIONS = new Set([0, 90, 180, 270]);
const MIN_TEXT = 20; // a page with less text than this is a picture: OCR it
const OCR_DPI = 200;
const OSD_MIN_CONFIDENCE = 1.5;
const TOOL_TIMEOUT = 60_000;

let toolsPromise;
/** Which command-line tools exist on this machine (checked once). */
export function tools() {
  toolsPromise ??= (async () => {
    const has = async (bin, args) => run(bin, args, { timeout: 10_000 }).then(() => true, (e) => e.code !== 'ENOENT');
    return { pdftotext: await has('pdftotext', ['-v']), pdftoppm: await has('pdftoppm', ['-v']), tesseract: await has('tesseract', ['--version']) };
  })();
  return toolsPromise;
}

export const normalRotation = (r) => (ROTATIONS.has(Number(r)) ? Number(r) : 0);

/** The digits of an invoice number as they would appear in a page's text. */
export const numberDigits = (number) => String(number ?? '').replace(/\D/g, '').replace(/^0+/, '');

/** True when the invoice number is printed in this text (digits with no other digit next to them). */
export function numberInText(text, number) {
  const printed = String(number ?? '').replace(/\D/g, '');
  const d = numberDigits(number);
  if (printed.length < 3 || !text) return false;
  // A short number like 0043 is looked for as printed, with its zeros; a longer one may lose or gain leading zeros.
  // Letters printed right before the digits (SI266001426) are often read by OCR as digits (1266001426): that many
  // extra digits may stand in front.
  const letters = /([A-Za-z]+)[\s-]?\d/.exec(String(number ?? ''))?.[1].length ?? 0;
  const re = new RegExp(`(?<!\\d)\\d{0,${letters}}${d.length >= 3 ? `0*${d}` : printed}(?!\\d)`);
  const plain = text.replace(/[\u200e\u200f\u202a-\u202e]/g, '');
  // A number is printed as 03/002901 or 03-002901, and OCR sometimes puts a space or a dot inside one: try once more
  // with the parts joined (0* in the pattern covers the leading zeros).
  return re.test(plain) || re.test(plain.replace(/(\d)[ .\/-](?=\d)/g, '$1'));
}

export async function pageCount(bytes) {
  return (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount();
}

/**
 * A new PDF with only these pages (1-based), each turned by `rotation` degrees clockwise on top of its own rotation.
 * The whole file with no turn comes back unchanged (the bytes stay exactly as the sender made them).
 */
export async function cutPages(bytes, pages, rotation = 0) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const n = src.getPageCount();
  const wanted = [...new Set((pages ?? []).map(Number).filter((p) => Number.isInteger(p) && p >= 1 && p <= n))].sort((a, b) => a - b);
  const all = wanted.length === 0 || wanted.length === n;
  const turn = normalRotation(rotation);
  if (all && turn === 0) return bytes;
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, (all ? src.getPageIndices() : wanted.map((p) => p - 1)));
  for (const page of copied) {
    if (turn) page.setRotation(degrees((page.getRotation().angle + turn) % 360));
    out.addPage(page);
  }
  return Buffer.from(await out.save({ useObjectStreams: false }));
}

/** An image turned by `rotation` degrees clockwise (JPEG/PNG stay in their format). */
export async function turnImage(bytes, rotation) {
  const turn = normalRotation(rotation);
  if (!turn) return bytes;
  const { default: sharp } = await import('sharp');
  return sharp(bytes).rotate(turn).toBuffer();
}

const withTemp = async (fn) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'invoice-pages-'));
  try { return await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

/** The text layer of every page (pdftotext), '' for pages without text. [] when pdftotext is missing. */
export async function textLayers(bytes) {
  if (!(await tools()).pdftotext) return [];
  return withTemp(async (dir) => {
    const file = path.join(dir, 'in.pdf');
    writeFileSync(file, bytes);
    const { stdout } = await run('pdftotext', ['-layout', file, '-'], { timeout: TOOL_TIMEOUT, maxBuffer: 64 * 1024 * 1024 });
    const pages = stdout.split('\f');
    if (pages.length > 1 && pages[pages.length - 1].trim() === '') pages.pop();
    return pages;
  });
}

/** One PDF page as a PNG (poppler renders it with the page's own rotation applied). */
async function renderPage(bytes, page, dir) {
  const file = path.join(dir, 'in.pdf');
  writeFileSync(file, bytes);
  await run('pdftoppm', ['-r', String(OCR_DPI), '-f', String(page), '-l', String(page), '-png', '-singlefile', file, path.join(dir, 'page')], { timeout: TOOL_TIMEOUT });
  return readFileSync(path.join(dir, 'page.png'));
}

/** Tesseract's orientation guess for a picture: { rotate: 0|90|180|270, confidence } or null. */
async function osd(png, dir) {
  const file = path.join(dir, 'osd.png');
  writeFileSync(file, png);
  try {
    const { stdout, stderr } = await run('tesseract', [file, '-', '--psm', '0'], { timeout: TOOL_TIMEOUT });
    const text = `${stdout}\n${stderr}`;
    const rotate = Number(/Rotate:\s*(\d+)/.exec(text)?.[1]);
    const confidence = Number(/Orientation confidence:\s*([\d.]+)/.exec(text)?.[1]);
    return ROTATIONS.has(rotate) && confidence >= OSD_MIN_CONFIDENCE ? { rotate, confidence } : null;
  } catch {
    return null; // "Too few characters" and the like
  }
}

/** Only the digits matter for the check, and the English model reads them fastest. */
async function ocr(png, rotation, dir) {
  const file = path.join(dir, `ocr-${rotation}.png`);
  writeFileSync(file, await turnImage(png, rotation));
  const { stdout } = await run('tesseract', [file, '-', '-l', 'eng', '--psm', '6'], { timeout: TOOL_TIMEOUT, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

/**
 * Reads one page of a PDF (or one image) as text, turning it upright first.
 * @returns {{ text, rotation, how: 'text'|'ocr'|'none' }}  rotation = the turn the page needs to read upright
 *          (0 when the text layer was used: a text layer does not tell the orientation).
 */
export async function readPage({ bytes, kind, page = 1, textLayer, number, rotationHint = 0 }) {
  const t = await tools();
  if (kind === 'pdf' && (textLayer ?? '').replace(/\s/g, '').length >= MIN_TEXT) return { text: textLayer, rotation: 0, how: 'text' };
  if (!t.tesseract || (kind === 'pdf' && !t.pdftoppm)) return { text: '', rotation: normalRotation(rotationHint), how: 'none' };
  return withTemp(async (dir) => {
    const png = kind === 'pdf' ? await renderPage(bytes, page, dir) : bytes;
    // The model's guess first; then the orientation tesseract sees; then the rest — until the number is read.
    const tried = new Map();
    const tryTurn = async (rotation) => {
      if (tried.has(rotation)) return false;
      const text = await ocr(png, rotation, dir).catch(() => '');
      tried.set(rotation, text);
      return !number || numberInText(text, number);
    };
    const hint = normalRotation(rotationHint);
    if (await tryTurn(hint)) return { text: tried.get(hint), rotation: hint, how: 'ocr' };
    const guess = await osd(png, dir);
    const order = [guess?.rotate, 0, 180, 90, 270].filter((r) => r !== undefined);
    for (const rotation of order) if (await tryTurn(rotation)) return { text: tried.get(rotation), rotation, how: 'ocr' };
    // Not read anywhere: the best guess of the orientation is tesseract's, else the model's.
    const rotation = guess?.rotate ?? hint;
    return { text: tried.get(rotation) ?? '', rotation, how: 'ocr' };
  });
}

/**
 * Decides which pages of a file are one invoice, and how to turn them.
 * @param file   { bytes, kind: 'pdf'|'image', ext, mimeType }
 * @param inv    { number, pages?: number[], rotation?: 0|90|180|270 }  the model's answer
 * @param cache  per-file memory (text layers, page readings) shared by the invoices of the same file
 * @param others the numbers of the other invoices in the same file: a chosen page that shows one of them and not
 *               this invoice's number belongs to that other invoice and is dropped
 * @returns {{ bytes, ext, mimeType, pages: number[]|null, page_count, rotation, check }}
 *   check: 'text' / 'ocr' = the number was read on the chosen pages; 'single' = a one-page file, nothing to choose;
 *   'model' = read nowhere, the model's pages taken because no other invoice's number is on them;
 *   'unverified' = the number was not found, so the whole file is kept (nothing is lost, a person may cut it later).
 */
export async function resolvePart(file, inv, cache = {}, { others = [] } = {}) {
  const want = [...new Set((inv.pages ?? []).map(Number).filter((p) => Number.isInteger(p) && p >= 1))].sort((a, b) => a - b);
  const hint = normalRotation(inv.rotation);
  const base = { ext: file.ext, mimeType: file.mimeType };

  if (file.kind === 'image') {
    const read = await readPage({ bytes: file.bytes, kind: 'image', number: inv.number, rotationHint: hint });
    const rotation = read.how === 'ocr' ? read.rotation : hint;
    const found = read.how === 'ocr' && numberInText(read.text, inv.number);
    return { ...base, bytes: await turnImage(file.bytes, rotation), pages: [1], page_count: 1, rotation, check: found ? 'ocr' : read.how === 'none' ? 'unverified' : 'single' };
  }

  // A PDF pdf-lib cannot open (broken, odd) is saved whole, as it came: an invoice is never lost over its pages.
  const n = (cache.count ??= await pageCount(file.bytes).catch(() => 0));
  if (!n) return { ...base, bytes: file.bytes, pages: null, page_count: null, rotation: hint, check: 'unverified' };
  const layers = (cache.layers ??= await textLayers(file.bytes).catch(() => []));
  cache.pages ??= new Map();
  const read = async (p) => {
    if (!cache.pages.has(p)) cache.pages.set(p, await readPage({ bytes: file.bytes, kind: 'pdf', page: p, textLayer: layers[p - 1], number: inv.number, rotationHint: hint }));
    return cache.pages.get(p);
  };
  const t = await tools();
  const canCheck = (t.tesseract && t.pdftoppm) || layers.some((l) => l.replace(/\s/g, '').length >= MIN_TEXT);
  const chosen = want.filter((p) => p <= n);
  const candidates = chosen.length ? chosen : n === 1 ? [1] : [];

  // 1. The model's pages hold the number?
  let pages = null;
  let check = 'unverified';
  let readings = [];
  if (candidates.length && canCheck) {
    readings = await Promise.all(candidates.map(read));
    const mine = (r) => numberInText(r.text, inv.number);
    if (readings.some(mine)) {
      const otherNumbers = others.filter((o) => numberDigits(o) !== numberDigits(inv.number));
      pages = candidates.filter((p, k) => mine(readings[k]) || !otherNumbers.some((o) => numberInText(readings[k].text, o)));
      check = readings.find(mine).how;
    }
  }
  // 2. Else: the pages of the file that do hold the number (the model's page numbers were off).
  if (!pages && canCheck && n > 1) {
    const hits = [];
    for (let p = 1; p <= n; p++) if (numberInText((await read(p)).text, inv.number)) hits.push(p);
    if (hits.length && hits.length <= 3 && hits[hits.length - 1] - hits[0] < 3) { pages = hits; check = (await read(hits[0])).how; }
  }
  // 3. The number was read nowhere (OCR misread it): the model's pages are taken when nothing speaks against them —
  //    none of them shows another invoice's number ('model'). A page that does belongs to that other invoice.
  if (!pages && candidates.length && canCheck && n > 1) {
    const otherNumbers = others.filter((o) => numberDigits(o) !== numberDigits(inv.number));
    const texts = await Promise.all(candidates.map(read));
    if (!texts.some((r) => otherNumbers.some((o) => numberInText(r.text, o)))) { pages = candidates; check = 'model'; }
  }
  // 4. Nothing found: a one-page file is the invoice itself ('single'); without the tools the model's pages are
  //    taken as they are; a bundle whose pages cannot be confirmed stays whole — nothing is lost.
  if (!pages) {
    if (n === 1) { pages = [1]; check = 'single'; }
    else if (candidates.length && !canCheck) { pages = candidates; check = 'unverified'; }
  }

  const first = pages ? await read(pages[0]).catch(() => null) : null;
  const rotation = first?.how === 'ocr' ? first.rotation : hint;
  const bytes = await cutPages(file.bytes, pages ?? [], rotation);
  return { ...base, ext: 'pdf', mimeType: 'application/pdf', bytes, pages, page_count: n, rotation, check };
}
