// node --test scripts/test_invoice_archive.js   (no Drive, no database)
import assert from "node:assert/strict";
import test from "node:test";
import { archiveRow, browseArchive, ARCHIVE_STRUCTURE } from "../shared/invoiceArchive.js";

const inv = (o) => ({ direction: "expense", party_folder: "אוטו דגים", from: "אוטו דגים בע\"מ", to: "פסטה לינה בע\"מ", party_tax_id: "511111111", number: "20558", total: 1170, currency: "ILS", date: "2026-10-05", file: "expense/אוטו דגים/20558.pdf", drive_file_id: "f1", filed_at: "2026-11-20T10:00:00.000Z", pages: [3], page_count: 36, page_check: "ocr", ...o });
const pasta = { name: "פסטה לינה בע״מ", target: "main" };
const ankor = { name: "אן-קור שירותי תוכנה בע״מ", target: "owner" };
const rows = [
  archiveRow(inv({}), pasta),
  archiveRow(inv({ number: "20469", date: "2026-10-01", file: "expense/אוטו דגים/20469.pdf", drive_file_id: "f2", same_number: true, books: { status: "not_booked" } }), pasta),
  archiveRow(inv({ party_folder: "דורגז החדשה בע״מ", from: "דורגז החדשה", party_tax_id: "522222222", number: "0043", date: "2026-11-02", total: 500, file: "expense/דורגז החדשה בע״מ/0043.pdf", drive_file_id: "f3", page_check: "unverified" }), pasta),
  archiveRow(inv({ direction: "income", party_folder: "Wolt Enterprises Israel Ltd", party_tax_id: "515887156", from: "פסטה לינה בע\"מ", to: "Wolt Enterprises Israel Ltd", number: "660370", date: "2026-11-30", total: 3809, file: "income/Wolt Enterprises Israel Ltd/660370.pdf", drive_file_id: "f4", filed_at: "2026-12-01T09:30:00Z" }), pasta),
  archiveRow(inv({ party_folder: "KSP", from: "KSP", party_tax_id: "533333333", to: "אן-קור", number: "SI266001426", total: 99, currency: "USD", date: "2026-09-09", file: "expense/KSP/SI266001426.jpg", drive_file_id: "f5" }), ankor),
  archiveRow(inv({ party_folder: "מישהו", from: "מישהו", party_tax_id: "", to: "פרטי", number: "7", date: "2026-08-01", file: "expense/מישהו/7.pdf", drive_file_id: "f6" }), { name: "_unmatched", unmatched: true, target: "main" }),
];

test("the row: the party is the folder name, the file name and type, the pages and their check, the found time in Israel", () => {
  const r = rows[0];
  assert.equal(r.company, "פסטה לינה בע״מ");
  assert.equal(r.party, "אוטו דגים");
  assert.equal(r.partyName, "אוטו דגים בע\"מ");
  assert.equal(r.ourName, "פסטה לינה בע\"מ");
  assert.equal(r.fileName, "20558.pdf");
  assert.equal(r.ext, "pdf");
  assert.deepEqual(r.pages, [3]);
  assert.equal(r.pageCount, 36);
  assert.equal(r.pageCheck, "ocr");
  assert.equal(r.foundLocal, "2026-11-20 12:00");
  assert.equal(rows[4].ext, "jpg");
  assert.equal(rows[3].party, "Wolt Enterprises Israel Ltd");
  assert.equal(rows[3].ourName, "פסטה לינה בע\"מ");
  assert.equal(rows[5].company, null);
  assert.equal(rows[5].unmatched, true);
});

test("level companies: every company with counts per direction, the unmatched folder last", () => {
  const r = browseArchive(rows);
  assert.equal(r.level, "companies");
  assert.deepEqual(r.companies.map((c) => c.company), ["פסטה לינה בע״מ", "אן-קור שירותי תוכנה בע״מ", null]);
  const p = r.companies[0];
  assert.equal(p.invoices, 4);
  assert.equal(p.expense.invoices, 3);
  assert.equal(p.expense.parties, 2);
  assert.equal(p.income.invoices, 1);
  assert.equal(p.total, 1170 + 1170 + 500 + 3809);
  assert.equal(p.sameNumber, 1);
  assert.equal(p.notBooked, 1);
  assert.equal(p.unverified, 1);
  assert.equal(p.from, "2026-10-01");
  assert.equal(p.to, "2026-11-30");
  assert.equal(p.lastFound, "2026-12-01 11:30");
  assert.deepEqual(r.companies[1].totals, { USD: 99 });
  assert.equal(r.total, 6);
});

test("level parties: a company named in any spelling, parties per direction with their sums", () => {
  const r = browseArchive(rows, { company: "פסטה לינה" });
  assert.equal(r.level, "parties");
  assert.deepEqual(r.parties.map((p) => [p.direction, p.party, p.invoices]), [["expense", "אוטו דגים", 2], ["expense", "דורגז החדשה בע״מ", 1], ["income", "Wolt Enterprises Israel Ltd", 1]]);
  assert.equal(r.parties[0].total, 2340);
  assert.equal(r.parties[0].partyTaxId, "511111111");
  const e = browseArchive(rows, { company: "pasta" });
  assert.equal(e.total, 0);
  assert.equal(browseArchive(rows, { company: "אן קור" }).total, 1);
  assert.equal(browseArchive(rows, { company: "פסטה לינה", direction: "income" }).parties.length, 1);
});

test("level invoices: a party, a number (leading zeros do not matter), words, dates, newest invoice date first", () => {
  const p = browseArchive(rows, { company: "פסטה", party: "אוטו" });
  assert.equal(p.level, "invoices");
  assert.deepEqual(p.rows.map((r) => r.number), ["20558", "20469"]);
  assert.deepEqual(browseArchive(rows, { number: "43" }).rows.map((r) => r.number), ["0043"]);
  assert.deepEqual(browseArchive(rows, { number: "0043" }).rows.map((r) => r.number), ["0043"]);
  assert.deepEqual(browseArchive(rows, { number: "7" }).rows.map((r) => r.number), ["7"]); // a short number: exact only
  assert.deepEqual(browseArchive(rows, { q: "wolt" }).rows.map((r) => r.number), ["660370"]);
  assert.deepEqual(browseArchive(rows, { q: "SI266001426" }).rows.map((r) => r.company), ["אן-קור שירותי תוכנה בע״מ"]);
  assert.deepEqual(browseArchive(rows, { party: "511111111" }).rows.map((r) => r.number), ["20558", "20469"]); // a tax id
  assert.deepEqual(browseArchive(rows, { from: "2026-11-01", to: "2026-11-30" }).rows.map((r) => r.number), ["660370", "0043"]);
  assert.equal(browseArchive(rows, { unmatched: "only" }).total, 1);
  assert.equal(browseArchive(rows, { unmatched: "hide" }).total, 5);
  assert.equal(browseArchive(rows, { company: "_unmatched" }).total, 1);
});

test("the structure text names the folder tree", () => {
  assert.match(ARCHIVE_STRUCTURE, /<our company>\/<expense \| income>\//);
});
