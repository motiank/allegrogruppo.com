// The invoice archive in Drive, as a tree to browse (owner 2026-12-03: "make sure the HQ has access to the invoices
// folder of Pastalina, understands the structure and is able to navigate"). The invoice agent files every invoice as
//   <target folder>/<company>/<expense|income>/<supplier or customer>/<invoice number>.pdf      (invoice-agent/README.md)
// with one index.json per company (one row per file). These rules turn the index rows into that tree: the companies,
// the parties (suppliers / customers) of a company, and the files of a party — with filters (a company, a direction, a
// party, an invoice number, words, invoice dates). Pure: no Drive, no database. Used by the admin Finance API
// (/finance/invoices/drive) and its test; Joya's calc drive_invoices and its archive page read that endpoint.
import { localTime } from "./invoiceLatest.js";

/** How the archive is built — given to the AI once so it can explain and navigate it. */
export const ARCHIVE_STRUCTURE =
  "Google Drive folder tree: <root folder>/<our company>/<expense | income>/<the supplier (expense) or the customer (income)>/<invoice number>.pdf (or .jpg / .png). " +
  "expense = invoices suppliers sent to our company; income = invoices our company issued to customers. Every company folder has an index.json with one row per file: " +
  "the two sides with their tax ids, number, document type, total with VAT, currency, date, allocation number, the file path and Drive id, the Gmail message it came from, " +
  "when the agent filed it (foundAt), the pages of the source file it was cut from and how the number on them was confirmed (pageCheck), " +
  "same_number when another file carries the same number with another total or date, and the books flag the admin writes after matching it with Hashavshevet. " +
  "The restaurant companies are in the accountant's 'Invoices' folder (target main); the owner's other companies are in his own Drive folder (target owner); " +
  "_unmatched holds invoices of no company of ours.";

const norm = (s) => String(s ?? "").toLowerCase().replace(/["'״׳.,\-\s]/g, "");
const digits = (s) => String(s ?? "").replace(/\D/g, "");
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const PAGE_CHECKS = { text: "the number was read on the pages' text", ocr: "the number was read by OCR on the page pictures", single: "a one-page file", model: "the pages the model named, no other invoice's number on them", unverified: "the pages could not be confirmed; the whole source file was kept" };

/** One index row → one archive row. folder = { name, unmatched, target }. */
export function archiveRow(inv, folder) {
  const income = inv.direction === "income";
  const ext = String(inv.file || "").match(/\.(\w+)$/)?.[1]?.toLowerCase() || "pdf";
  return {
    company: folder.unmatched ? null : folder.name,
    unmatched: Boolean(folder.unmatched),
    target: folder.target || "main",
    direction: inv.direction || null,
    party: inv.party_folder || (income ? inv.to : inv.from) || null, // the folder name = the supplier or the customer
    partyName: (income ? inv.to : inv.from) || null,
    partyTaxId: inv.party_tax_id || null,
    ourName: (income ? inv.from : inv.to) || null,
    number: inv.number ?? null,
    docType: inv.doc_type || null,
    total: inv.total ?? null,
    currency: inv.currency || "ILS",
    date: inv.date || null,
    allocationNumber: inv.allocation_number || null,
    file: inv.file || null,
    fileName: inv.file ? String(inv.file).split("/").pop() : null,
    ext,
    driveFileId: inv.drive_file_id || null,
    foundAt: inv.filed_at || null,
    foundLocal: localTime(inv.filed_at),
    mailbox: inv.gmail_account || "main",
    books: inv.books?.status || null,
    pages: Array.isArray(inv.pages) ? inv.pages : null,
    pageCount: inv.page_count ?? null,
    pageCheck: inv.page_check || null,
    sameNumber: inv.same_number === true,
    sourceFile: inv.source_file || null,
  };
}

const byDateDesc = (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.foundAt || "").localeCompare(String(a.foundAt || ""));

function sums(rows) {
  const byCurrency = {};
  for (const r of rows) byCurrency[r.currency] = round2((byCurrency[r.currency] || 0) + Number(r.total || 0));
  const dates = rows.map((r) => r.date).filter(Boolean).sort();
  const found = rows.map((r) => r.foundAt).filter(Boolean).sort();
  return {
    invoices: rows.length,
    total: byCurrency.ILS ?? 0,
    totals: byCurrency,
    from: dates[0] || null,
    to: dates[dates.length - 1] || null,
    lastFound: localTime(found[found.length - 1]),
    sameNumber: rows.filter((r) => r.sameNumber).length,
    notBooked: rows.filter((r) => r.books === "not_booked" || r.books === "amount_differs").length,
    unverified: rows.filter((r) => r.pageCheck === "unverified").length,
  };
}

const matchName = (value, q) => norm(value).includes(norm(q));
const matchNumber = (row, number) => {
  const want = String(number ?? "").trim();
  if (!want) return true;
  const n = String(row.number ?? "");
  if (n === want || norm(n) === norm(want)) return true;
  const d = digits(want);
  return d.replace(/^0+/, "").length >= 2 && digits(n).replace(/^0+/, "") === d.replace(/^0+/, "");
};

/**
 * The archive filtered and grouped. rows = archiveRow() of every index row; f = { company? (part of our company's
 * name), direction? ("expense" | "income"), party? (part of the supplier / customer name), number? (an invoice number,
 * exact — leading zeros do not matter), q? (part of a party name, an invoice number or a file name), from?, to?
 * (invoice dates), unmatched? ("only" | "hide") }.
 * @returns {{ level, companies, parties, rows, total }} level = "companies" (nothing narrowed the archive), "parties" (a
 * company is named, no party / number / words), "invoices" (a party, a number or words). companies = every company that
 * still has rows, with counts per direction; parties = one row per company × direction × party; rows = the invoices,
 * newest invoice date first.
 */
export function browseArchive(rows, f = {}) {
  let list = rows;
  if (f.unmatched === "only") list = list.filter((r) => r.unmatched);
  if (f.unmatched === "hide") list = list.filter((r) => !r.unmatched);
  if (f.company) list = list.filter((r) => (r.company ? matchName(r.company, f.company) : matchName("_unmatched", f.company) || matchName(r.ourName, f.company)));
  if (f.direction) list = list.filter((r) => r.direction === f.direction);
  if (f.party) list = list.filter((r) => matchName(r.party, f.party) || matchName(r.partyName, f.party) || (digits(f.party).length >= 5 && r.partyTaxId === digits(f.party)));
  if (f.number) list = list.filter((r) => matchNumber(r, f.number));
  if (f.q) list = list.filter((r) => matchName(r.party, f.q) || matchName(r.partyName, f.q) || matchNumber(r, f.q) || String(r.number ?? "").includes(String(f.q).trim()) || matchName(r.fileName, f.q));
  if (f.from) list = list.filter((r) => r.date && r.date >= f.from);
  if (f.to) list = list.filter((r) => r.date && r.date <= f.to);
  list = [...list].sort(byDateDesc);

  const companies = [];
  const coKey = (r) => `${r.target}:${r.company ?? "_unmatched"}`;
  const coMap = new Map();
  for (const r of list) {
    if (!coMap.has(coKey(r))) coMap.set(coKey(r), []);
    coMap.get(coKey(r)).push(r);
  }
  for (const [, rs] of coMap) {
    const r0 = rs[0];
    const exp = rs.filter((r) => r.direction === "expense");
    const inc = rs.filter((r) => r.direction === "income");
    companies.push({
      company: r0.company, unmatched: r0.unmatched, target: r0.target, ...sums(rs),
      expense: { parties: new Set(exp.map((r) => r.party)).size, ...sums(exp) },
      income: { parties: new Set(inc.map((r) => r.party)).size, ...sums(inc) },
    });
  }
  companies.sort((a, b) => Number(a.unmatched) - Number(b.unmatched) || b.invoices - a.invoices);

  const partyMap = new Map();
  for (const r of list) {
    const k = `${coKey(r)}|${r.direction}|${r.party}`;
    if (!partyMap.has(k)) partyMap.set(k, []);
    partyMap.get(k).push(r);
  }
  const parties = [...partyMap.values()].map((rs) => {
    const r0 = rs[0];
    const taxIds = [...new Set(rs.map((r) => r.partyTaxId).filter(Boolean))];
    return { company: r0.company, unmatched: r0.unmatched, target: r0.target, direction: r0.direction, party: r0.party, partyTaxId: taxIds[0] || null, ...sums(rs) };
  });
  parties.sort((a, b) => String(a.company || "").localeCompare(String(b.company || "")) || String(a.direction).localeCompare(String(b.direction)) || b.invoices - a.invoices);

  const narrowed = Boolean(f.party || f.number || f.q);
  const level = narrowed ? "invoices" : f.company ? "parties" : "companies";
  return { level, companies, parties, rows: list, total: list.length };
}

/** What a page_check value means, for the AI's note. */
export const pageChecks = PAGE_CHECKS;
