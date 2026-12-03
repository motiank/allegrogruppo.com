// Rules of shared/invoiceTracking.js (supplier invoices in Drive against the books), with made-up data. No database:
//   $ node --test scripts/test_invoice_tracking.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { trackInvoices, filterTracking, lastDigitsFit, allocationKey, bookNumber } from "../shared/invoiceTracking.js";

test("helpers: 3 last digits, allocation key, the books' number from אסמכתא 2 else אסמכתא 1", () => {
  assert.ok(lastDigitsFit("20558", 558));
  assert.ok(lastDigitsFit("20558", "30558")); // the last three agree — enough for the rule (the date and the sum must agree too)
  assert.ok(!lastDigitsFit("20558", "20559"));
  assert.ok(!lastDigitsFit("58", "58")); // fewer than 3 digits on a side: never
  assert.equal(allocationKey("000123456789"), "123456789");
  assert.equal(allocationKey("0"), null);
  assert.equal(allocationKey(null), null);
  assert.equal(bookNumber({ reference: 0, reference2: 70821 }), "70821");
  assert.equal(bookNumber({ reference: 4411, reference2: 0 }), "4411");
  assert.equal(bookNumber({ reference: 0, reference2: null }), null);
});

const drive = [
  { number: "70821", allocation_number: "123456789", date: "2026-09-30", total: 2500, party_folder: "סוסון הים", drive_file_id: "A" }, // by allocation (date and sum differ a bit)
  { number: "20558", date: "2026-09-10", total: 1180, party_folder: "אוטו דגים", drive_file_id: "B" }, // by number + date + sum (books keep 558)
  { number: "30558", date: "2026-09-10", total: 1180, party_folder: "אוטו דגים", drive_file_id: "C" }, // same date and sum, 3 last digits agree with the second 558 entry
  { number: "9001", date: "2026-09-12", total: 400, party_folder: "דרך ארץ", drive_file_id: "D" }, // same number and sum, another date → unmatched
  { number: "9002", date: "2026-09-13", total: 500, party_folder: "דרך ארץ", drive_file_id: "E" }, // same number and date, another sum → unmatched
];
const books = [
  { year: 2026, transId: 1, date: "2026-10-02", amount: 2500.03, reference: 0, reference2: 821, allocationNumber: "123456789", accountKey: "500148", accountName: "סוסון הים של מישל", type: "ח18", posted: true },
  { year: 2026, transId: 2, date: "2026-09-10", amount: 1180, reference: 0, reference2: 20558, accountKey: "500040", accountName: "אוטו דגים", type: "ח18", posted: true },
  { year: 2026, transId: 3, date: "2026-09-10", amount: 1180, reference: 0, reference2: 558, accountKey: "500040", accountName: "אוטו דגים", type: "ח18", posted: true },
  { year: 2026, transId: 4, date: "2026-09-15", amount: 400, reference: 9001, reference2: 0, accountKey: "500050", accountName: "דרך ארץ", type: "ח18", posted: true },
  { year: 2026, transId: 5, date: "2026-09-13", amount: 550, reference: 0, reference2: 9002, accountKey: "500050", accountName: "דרך ארץ", type: "ח18", posted: true },
  { year: 2026, transId: 6, date: "2026-08-01", amount: 99, reference: 0, reference2: 777, accountKey: "500050", accountName: "דרך ארץ", type: "ח18", posted: true }, // before the period: not in booksOnly
];

test("the match: allocation first, then number + date + sum; the rest stays on its own side", () => {
  const r = trackInvoices(drive, books, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(r.matched.map((m) => [m.drive.driveFileId, m.books.transId, m.how]).sort(), [["A", 1, "allocation"], ["B", 2, "number"], ["C", 3, "number"]]);
  const a = r.matched.find((m) => m.drive.driveFileId === "A");
  assert.equal(a.books.number, "821"); // the books' number is אסמכתא 2
  assert.equal(a.books.allocationNumber, "123456789");
  assert.equal(a.books.total, 2500.03);
  const b = r.matched.find((m) => m.drive.driveFileId === "B");
  assert.equal(b.books.number, "20558"); // the longer shared suffix wins over the 558 entry
  assert.deepEqual(r.driveOnly.map((x) => x.driveFileId), ["E", "D"]); // newest first
  assert.deepEqual(r.booksOnly.map((x) => x.transId), [4, 5]);
  assert.equal(r.booksOnly[0].number, "9001"); // אסמכתא 1 when אסמכתא 2 is 0
  assert.deepEqual(r.summary.matched, { count: 3, total: 4860, byHow: { allocation: 1, number: 2 } });
  assert.deepEqual(r.summary.driveOnly, { count: 2, total: 900 });
  assert.deepEqual(r.summary.booksOnly, { count: 2, total: 950 });
  assert.equal(r.summary.books.entries, 4); // the August and October entries are outside the period
});

test("an entry is used once; an allocation number alone never matches on a blank", () => {
  const r = trackInvoices(
    [{ number: "1", allocation_number: "0", date: "2026-01-01", total: 10 }, { number: "2", allocation_number: "", date: "2026-01-01", total: 10 }],
    [{ transId: 1, date: "2026-01-01", amount: 10, reference2: 0, allocationNumber: "0" }],
  );
  assert.equal(r.matched.length, 0); // "0" is no allocation number, and 1-digit numbers never fit
  assert.equal(r.driveOnly.length, 2);
  assert.equal(r.booksOnly.length, 1);
});

test("filterTracking: a name, a number or an allocation number", () => {
  const r = trackInvoices(drive, books, { from: "2026-09-01", to: "2026-09-30" });
  assert.equal(filterTracking(r, "אוטו").matched.length, 2);
  assert.equal(filterTracking(r, "אוטו").driveOnly.length, 0);
  assert.equal(filterTracking(r, "9001").driveOnly.length, 1);
  assert.equal(filterTracking(r, "9001").booksOnly.length, 1);
  assert.equal(filterTracking(r, "123456789").matched.length, 1);
  assert.equal(filterTracking(r, "").filtered, undefined);
});
