// Where an invoice goes in Drive, and the filing itself.
//   <root>/<company>/index.json
//   <root>/<company>/income/<customer>/<number>.pdf
//   <root>/<company>/expense/<supplier>/<number>.pdf
// An invoice between two of our companies is filed twice: income for one, expense for the other.
import { createHash } from 'crypto';

export const UNMATCHED = '_unmatched';
export const md5 = (bytes) => createHash('md5').update(bytes).digest('hex');

const digits = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
const plainName = (s) => String(s ?? '').toLowerCase().replace(/בע["'״׳]?מ|\bltd\.?|\binc\.?|\bllc\b/g, '').replace(/["'״׳.,\-\s]/g, '');

export const safeName = (s) => String(s).replace(/"/g, '״').replace(/[\\/:*?<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').replace(/\s+/g, ' ').trim().slice(0, 100);

export function findCompany(name, taxId, companies) {
  const id = digits(taxId);
  if (id) {
    const hit = companies.find((c) => (c.taxIds ?? []).some((t) => digits(t) === id));
    if (hit) return hit;
  }
  // The name may have a branch added: פסטה לינה בע"מ (ג'ויה רום רמת החייל).
  const n = plainName(name);
  // taxIdOnly: the company's name is also a branch name of another company, so only its tax id counts.
  return n ? companies.find((c) => !c.taxIdOnly && [c.name, ...(c.aliases ?? [])].some((a) => plainName(a).length >= 5 && n.includes(plainName(a)))) : undefined;
}

export function route(inv, companies) {
  const seller = findCompany(inv.from_name, inv.from_tax_id, companies);
  const buyer = findCompany(inv.to_name, inv.to_tax_id, companies);
  const out = [];
  if (seller) out.push({ company: seller.name, direction: 'income', party: inv.to_name, partyTaxId: inv.to_tax_id });
  if (buyer) out.push({ company: buyer.name, direction: 'expense', party: inv.from_name, partyTaxId: inv.from_tax_id });
  if (!out.length) out.push({ company: UNMATCHED, direction: 'expense', party: inv.from_name, partyTaxId: inv.from_tax_id });
  return out;
}

/** Why an invoice must not be filed, or null if it is fine. */
export function problem(inv, files) {
  if (!safeName(inv.number)) return 'no invoice number';
  if (!inv.from_name && !inv.from_tax_id) return 'no issuer';
  if (!Number.isFinite(inv.total) || inv.total === 0) return 'no total';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.date)) return `bad date "${inv.date}"`;
  if (!files.some((f) => f.id === inv.file_id)) return `unknown file "${inv.file_id}"`;
  return null;
}

const sameMoney = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
/** The same document: same number, same total, same date. A row with the same number but another total or date is another document (or a misread), never a duplicate. */
export const sameDocument = (row, inv) => sameMoney(row.total, inv.total) && row.date === inv.date;

/** `48213.pdf`, `48213 (2).pdf`, `48213 (3).pdf`… — the first name not yet used in the folder or the index. */
export async function freeName({ store, folderId, index, direction, party, number, ext }) {
  const used = new Set(index.invoices.filter((i) => i.direction === direction && i.party_folder === party).map((i) => i.file.split('/').pop()));
  for (let n = 1; ; n++) {
    const name = `${number}${n > 1 ? ` (${n})` : ''}.${ext}`;
    if (!used.has(name) && !(await store.findFile(name, folderId))) return name;
  }
}

/**
 * Files one invoice in one place. Safe to repeat after a crash: nothing is filed twice.
 * `part` = the invoice's own pages, upright (src/pages.js); without it the whole file is saved as it came.
 * The same document again (number, total and date) is a duplicate. The same number with another total or date is
 * filed next to it as "<number> (2).pdf" and both rows get `same_number`: a person must look — a file is never
 * dropped because another file already had its name.
 */
export async function fileInvoice({ store, rootId, place, inv, file, part, email }) {
  const companyId = await store.folder(safeName(place.company), rootId);
  const index = (await store.readJson('index.json', companyId)) ?? { company: place.company, invoices: [] };
  const taxId = digits(place.partyTaxId);
  const known = taxId ? index.invoices.find((i) => i.direction === place.direction && digits(i.party_tax_id) === taxId) : null;
  const party = known?.party_folder ?? (safeName(place.party || place.partyTaxId) || 'unknown');
  const number = safeName(inv.number);
  const p = part ?? { bytes: file.bytes, ext: file.ext, mimeType: file.mimeType, pages: null, page_count: null, rotation: 0, check: 'none' };
  const ext = p.ext || file.ext || 'pdf';

  const sameNumber = index.invoices.filter((i) => i.direction === place.direction && i.party_folder === party && i.number === number);
  if (sameNumber.some((i) => sameDocument(i, inv))) return { duplicate: true, conflict: false, company: place.company, number };

  const directionId = await store.folder(place.direction, companyId);
  const partyId = await store.folder(party, directionId);
  let name = sameNumber.length ? await freeName({ store, folderId: partyId, index, direction: place.direction, party, number, ext }) : `${number}.${ext}`;
  let fileId = await store.findFile(name, partyId);
  if (fileId && index.invoices.some((i) => i.drive_file_id === fileId)) fileId = null; // the name is taken by another row's file
  // A file with this name and no row: left by a crash after the upload — ours if the bytes are the same, else keep both.
  if (fileId && store.md5 && (await store.md5(fileId)) !== md5(p.bytes)) fileId = null;
  if (!fileId && await store.findFile(name, partyId)) name = await freeName({ store, folderId: partyId, index, direction: place.direction, party, number, ext });
  fileId ??= await store.upload(name, partyId, p.mimeType || file.mimeType, p.bytes);

  const row = {
    direction: place.direction,
    party_folder: party,
    party_tax_id: place.partyTaxId,
    from: inv.from_name,
    from_tax_id: inv.from_tax_id,
    to: inv.to_name,
    to_tax_id: inv.to_tax_id,
    number,
    doc_type: inv.doc_type,
    total: inv.total,
    currency: inv.currency,
    date: inv.date,
    allocation_number: inv.allocation_number,
    file: `${place.direction}/${party}/${name}`,
    drive_file_id: fileId,
    source_file: file.name ?? null,
    pages: p.pages ?? null,
    page_count: p.page_count ?? null,
    rotation: p.rotation ?? 0,
    page_check: p.check ?? 'none',
    gmail_message_id: email.id,
    ...(email.account ? { gmail_account: email.account } : {}),
    filed_at: new Date().toISOString(),
  };
  if (sameNumber.length) {
    row.same_number = true;
    for (const i of sameNumber) i.same_number = true;
  }
  index.invoices.push(row);
  index.updated_at = new Date().toISOString();
  // The Allegro admin writes a `books` flag into the rows (matched with Hashavshevet or not; admin
  // /finance/invoices/drive-check). It may have done so while this email was read: take its flags from the
  // current copy before writing, so they are not lost. The agent itself never sets or changes `books`.
  const current = await store.readJson('index.json', companyId);
  if (current?.invoices) {
    const flags = new Map(current.invoices.filter((i) => i.books && i.drive_file_id).map((i) => [i.drive_file_id, i.books]));
    for (const i of index.invoices) if (!i.books && flags.has(i.drive_file_id)) i.books = flags.get(i.drive_file_id);
    if (current.books_checked_at && !index.books_checked_at) index.books_checked_at = current.books_checked_at;
  }
  await store.writeJson('index.json', companyId, index);
  return { duplicate: false, conflict: sameNumber.length > 0, company: place.company, number, name };
}
