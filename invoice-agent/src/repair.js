// Repairs the files already in Drive: an invoice filed with the whole scan bundle it came in (one PDF, many
// invoices) gets only its own pages; pages that are upside down are turned upright; and every row of index.json
// says which pages it holds and how they were checked. Nothing is read again from Gmail. Each file is changed IN
// PLACE (same Drive id, same name, same link), so the admin's `books` flags and every saved link keep working.
//
//   npm run repair -- --dry-run                       download, read the pages, print what would change, write nothing
//   npm run repair                                     do it
//   npm run repair -- --company "פסטה" --party "אוטו"   only matching company / party folders
//   npm run repair -- --all                            also rows already checked by an earlier repair or by the agent
//   npm run repair -- --no-model                       bundles: page texts only, do not ask Claude for the pages
//
// Downloads are kept in data/repair-cache/<md5> (one copy per distinct content), the results of every row in
// data/repair-state.json, so a stopped run continues where it was. Rows whose number is on no page of the file are
// left as they are and listed at the end (the whole file is still there: nothing is lost).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { config, loadCompanies, loadTargets, paths } from './config.js';
import { createDrive } from './drive.js';
import { md5 as md5Of } from './filing.js';
import { loadClient } from './google.js';
import { createModel } from './model.js';
import { cutPages, numberInText, pageCount, readPage, resolvePart, textLayers, tools } from './pages.js';
import { freeLock, takeLock } from './state.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const log = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const CHECKED = new Set(['text', 'ocr', 'single', 'model']);
const IMAGE_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

const cacheDir = path.join(paths.data, 'repair-cache');
const stateFile = path.join(paths.data, 'repair-state.json');
mkdirSync(cacheDir, { recursive: true });
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { rows: {} };
const saveState = () => { writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 1)); renameSync(`${stateFile}.tmp`, stateFile); };

const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
const wholeFile = (part) => !part.pages || part.pages.length === part.page_count;

/** What a row needs: 'cut' (own pages), 'turn' (rotation only), 'none', or 'unverified' (number not found in a bundle). */
export function decide(part) {
  if (!part.pages) return 'unverified';
  if (!wholeFile(part)) return 'cut';
  if (part.rotation) return 'turn';
  return 'none';
}

/** The prompt for a bundle whose numbers OCR could not read: the model names the pages of each number. */
const PAGES_PROMPT = `You get one PDF file that holds several invoices, and a list of invoice numbers. For every number in the list, say which pages of the file show that invoice, in order (the first page of the file is 1; an invoice that goes on over several pages gets all of them, also a page that does not repeat the number), and how many degrees clockwise the pages must be turned to read upright (0, 90, 180 or 270). Give every invoice only its own pages, never the pages of another invoice. A number you cannot find gets an empty page list. Never guess.`;
const PAGES_SCHEMA = { type: 'object', additionalProperties: false, required: ['invoices'], properties: { invoices: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['number', 'pages', 'rotation'], properties: { number: { type: 'string' }, pages: { type: 'array', items: { type: 'integer', minimum: 1 } }, rotation: { type: 'integer', enum: [0, 90, 180, 270] } } } } } };

async function main() {
  const dryRun = flag('--dry-run');
  const t = await tools();
  log(`tools: pdftotext ${t.pdftotext}, pdftoppm ${t.pdftoppm}, tesseract ${t.tesseract}${t.tesseract && t.pdftoppm ? '' : ' — scanned pages cannot be checked or turned without pdftoppm and tesseract'}`);
  const companies = loadCompanies();
  const auth = loadClient();
  const store = createDrive(auth);
  const companyFilter = opt('--company');
  const partyFilter = opt('--party');
  const askModel = flag('--no-model') ? null : createModel({ cli: config.claudeBin, model: config.model, workDir: path.join(paths.claudeWork, 'empty'), systemPrompt: PAGES_PROMPT, schema: PAGES_SCHEMA });
  const totals = { rows: 0, checked: 0, cut: 0, turn: 0, none: 0, unverified: 0, skipped: 0, sameNumber: 0, failed: 0 };
  const leftovers = [];
  const unread = [];

  for (const target of loadTargets()) {
    const rootId = target.folderId ?? (await store.folder(target.folderName));
    for (const folder of await store.folders(rootId)) {
      if (companyFilter && !folder.name.includes(companyFilter)) continue;
      const index = await store.readJson('index.json', folder.id);
      if (!index?.invoices?.length) continue;
      const rows = index.invoices.filter((r) => !partyFilter || (r.party_folder ?? '').includes(partyFilter));
      if (!rows.length) continue;
      log(`${target.name} / ${folder.name}: ${rows.length} rows`);

      // Drive's checksum of every file in the company folder: the same bundle was uploaded once per invoice.
      const meta = new Map();
      const walk = async (id) => {
        for (const f of await store.files(id)) meta.set(f.id, f);
        for (const sub of await store.folders(id)) await walk(sub.id);
      };
      await walk(folder.id);

      // Rows by content: one download and one reading per distinct file.
      const byMd5 = new Map();
      for (const row of rows) {
        totals.rows++;
        const done = state.rows[row.drive_file_id];
        if (!flag('--all') && (done?.applied || (CHECKED.has(row.page_check) && row.pages))) { totals.skipped++; continue; }
        const m = meta.get(row.drive_file_id);
        if (!m) { log(`  ${row.file}: file ${row.drive_file_id} not found in Drive`); totals.failed++; continue; }
        const key = m.md5Checksum ?? row.drive_file_id;
        if (!byMd5.has(key)) byMd5.set(key, { meta: m, rows: [] });
        byMd5.get(key).rows.push(row);
      }

      const updates = new Map(); // drive_file_id → fields for the row
      for (const [key, group] of byMd5) {
        const file = await fetchFile(store, group.meta, key);
        if (!file) { totals.failed += group.rows.length; continue; }
        const numbers = group.rows.map((r) => r.number);
        const cache = {};
        const label = `${group.rows[0].file}${group.rows.length > 1 ? ` (+${group.rows.length - 1} more rows, same content)` : ''}`;
        let parts;
        try {
          const wasBundle = group.rows.length === 1 && state.rows[group.rows[0].drive_file_id]?.bundle && (await pageCount(file.bytes).catch(() => 0)) > 1;
          if (group.rows.length === 1 && !wasBundle) {
            // One row, one file: the whole file is that invoice (a long invoice has several pages). Only the turn.
            parts = [await resolveWhole(file, group.rows[0].number, cache)];
          } else {
            // A bundle: the model names each invoice's pages (a continuation page has no number of its own), the
            // page texts confirm them; a number the model missed falls back to the page that holds it.
            const hints = askModel ? await askPages(askModel, file, numbers).catch((e) => { log(`  ${label}: the model could not help (${e.message})`); return new Map(); }) : new Map();
            parts = [];
            for (const row of group.rows) {
              const h = hints.get(row.number);
              const part = await resolvePart(file, { number: row.number, pages: h?.pages ?? [], rotation: h?.rotation ?? 0 }, cache, { others: numbers });
              parts.push(part);
            }
          }
        } catch (e) {
          log(`  ${label}: cannot read (${e.message})`); totals.failed += group.rows.length; continue;
        }
        const summary = parts.map((p, k) => `${group.rows[k].number}:${decide(p)}${p.pages ? ` p${p.pages.join('+')}` : ''}${p.rotation ? ` ${p.rotation}°` : ''}`).join(' ');
        log(`  ${label}: ${cache.count ?? 1} page(s) → ${summary}`);
        for (const [k, row] of group.rows.entries()) {
          const part = parts[k];
          const action = decide(part);
          totals[action === 'unverified' ? 'unverified' : action]++;
          // One row, one file: the whole file is that invoice even when its number could not be read. Several rows on
          // the same content = a bundle that could not be cut: listed at the end.
          if (action === 'unverified') (group.rows.length > 1 ? leftovers : unread).push(`${folder.name} / ${row.file} (${part.page_count} pages)`);
          const fields = { pages: part.pages ?? null, page_count: part.page_count ?? null, rotation: part.rotation ?? 0, page_check: part.check, repaired_at: new Date().toISOString() };
          if (action === 'cut' || action === 'turn') {
            if (!dryRun) await store.replace(row.drive_file_id, part.mimeType, part.bytes);
            // After the cut the file holds only these pages: the row says so.
            fields.pages = part.pages.map((_, i) => i + 1);
            fields.page_count = part.pages.length;
            fields.source_pages = part.pages;
            fields.rotation = 0;
            fields.source_rotation = part.rotation;
            fields.source_page_count = part.page_count;
          }
          if (action === 'none' && !row.pages) { fields.pages = part.pages; }
          updates.set(row.drive_file_id, fields);
          // unverified: tried again next run. bundle: several rows had this content, so a later pass still treats the file as a bundle
          // when the other rows were cut already.
          state.rows[row.drive_file_id] = { ...fields, action, bundle: group.rows.length > 1, applied: !dryRun && action !== 'unverified', at: new Date().toISOString() };
          totals.checked++;
        }
        saveState();
      }

      if (!updates.size || dryRun) continue;
      // The index is written under the run lock, from a fresh copy: the 15-minute job may have added rows meanwhile.
      while (!takeLock(paths.lock)) await sleep(5_000);
      try {
        const fresh = (await store.readJson('index.json', folder.id)) ?? index;
        for (const row of fresh.invoices) { const u = updates.get(row.drive_file_id); if (u) Object.assign(row, u); }
        totals.sameNumber += markSameNumber(fresh.invoices);
        fresh.updated_at = new Date().toISOString();
        await store.writeJson('index.json', folder.id, fresh);
        log(`  index.json written (${updates.size} rows updated)`);
      } finally {
        freeLock(paths.lock);
      }
    }
  }
  log(`done${dryRun ? ' (dry run, nothing written)' : ''}: ${JSON.stringify(totals)}`);
  if (unread.length) console.log(`\nOne invoice per file, number not read on its pages — kept as it is (${unread.length}):\n  ${unread.join('\n  ')}`);
  if (leftovers.length) console.log(`\nNumber not found on any page — left whole (${leftovers.length}):\n  ${leftovers.join('\n  ')}\n${askModel ? '' : 'Run again without --no-model to let Claude name their pages.'}`);
}

/** A one-invoice file: kept whole; turned upright when its first page is upside down. */
async function resolveWhole(file, number, cache) {
  if (file.kind === 'image') return resolvePart(file, { number, pages: [1], rotation: 0 }, cache);
  const n = (cache.count ??= await pageCount(file.bytes).catch(() => 0));
  if (!n) return { bytes: file.bytes, mimeType: file.mimeType, pages: null, page_count: null, rotation: 0, check: 'unverified' };
  const layers = (cache.layers ??= await textLayers(file.bytes).catch(() => []));
  const read = await readPage({ bytes: file.bytes, kind: 'pdf', page: 1, textLayer: layers[0], number, rotationHint: 0 });
  const rotation = read.how === 'ocr' ? read.rotation : 0;
  const all = Array.from({ length: n }, (_, i) => i + 1);
  const found = numberInText(read.text, number) || layers.some((l) => numberInText(l, number));
  const how = numberInText(read.text, number) ? read.how : 'text'; // found on the first page, or in the text of a later page
  return { bytes: await cutPages(file.bytes, all, rotation), mimeType: 'application/pdf', pages: all, page_count: n, rotation, check: found ? how : n === 1 ? 'single' : 'unverified' };
}

/** The model's pages and rotation for every number in a bundle: Map(number → { pages, rotation }). */
async function askPages(ask, file, numbers) {
  const answer = await ask([{ type: 'text', text: `Invoice numbers: ${numbers.join(', ')}\nThe file comes next.` }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.bytes.toString('base64') } }, { type: 'text', text: 'Give the pages of every number.' }]);
  const out = new Map();
  for (const a of answer.invoices ?? []) {
    const number = numbers.find((x) => x === a.number) ?? numbers.find((x) => x.replace(/\D/g, '') === String(a.number).replace(/\D/g, ''));
    if (number && a.pages?.length) out.set(number, { pages: a.pages, rotation: a.rotation });
  }
  return out;
}

/** Rows with the same number in the same folder but another total or date: both get same_number. */
export function markSameNumber(rows) {
  let n = 0;
  const groups = new Map();
  for (const r of rows) { const k = `${r.direction}/${r.party_folder}/${r.number}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const differ = g.some((r) => g.some((o) => o !== r && (Math.abs(Number(o.total) - Number(r.total)) >= 0.005 || o.date !== r.date)));
    if (differ) for (const r of g) { if (!r.same_number) { r.same_number = true; n++; } }
  }
  return n;
}

/** The file's bytes (from the local cache when already downloaded) as src/files.js shapes them. */
async function fetchFile(store, meta, key) {
  const local = path.join(cacheDir, key);
  let bytes;
  try {
    bytes = existsSync(local) ? readFileSync(local) : await store.download(meta.id);
    if (!existsSync(local)) writeFileSync(local, bytes);
  } catch (e) { log(`  ${meta.name}: download failed (${e.message})`); return null; }
  if (meta.md5Checksum && md5Of(bytes) !== meta.md5Checksum) { log(`  ${meta.name}: checksum differs, downloading again`); bytes = await store.download(meta.id); writeFileSync(local, bytes); }
  const ext = path.extname(meta.name).slice(1).toLowerCase();
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { id: meta.id, name: meta.name, bytes, kind: 'pdf', ext: 'pdf', mimeType: 'application/pdf' };
  if (IMAGE_EXT[ext]) return { id: meta.id, name: meta.name, bytes, kind: 'image', ext, mimeType: IMAGE_EXT[ext] };
  log(`  ${meta.name}: not a PDF or an image, left as it is`);
  return null;
}

if (process.argv[1]?.endsWith('repair.js')) main().then(() => process.exit(0), (e) => { console.error(`STOPPED: ${e.message}`); process.exit(1); });
