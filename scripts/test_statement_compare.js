// Rules of shared/statementCompare.js (a party's statement against our account card), with made-up data.
//   $ node --test scripts/test_statement_compare.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareStatements, toEvents, referenceFits, numberFits } from "../shared/statementCompare.js";

test("numbers fit by their last digits (4+)", () => {
  assert.ok(referenceFits("94879045", 9045));
  assert.ok(referenceFits(9045, "94879045"));
  assert.ok(!referenceFits("123", 123));
  assert.ok(!referenceFits(null, 9045));
});

test("their invoice number matches our אסמכתא 2 (reference 0, the number in reference2) — by number, not only by date", () => {
  assert.ok(numberFits({ reference: "70821" }, { reference: 0, reference2: 70821 }));
  assert.ok(!numberFits({ reference: "70821" }, { reference: 0, reference2: 70822 }));
  const theirs = { perspective: "supplier", rows: [{ date: "2026-09-30", reference: "70821", description: "חשבונית", debit: 2500, credit: 0 }] };
  const ours = { lines: [
    { date: "2026-07-01", reference: 0, reference2: 70821, description: "סוסון הים", type: "ח18", debit: 0, credit: 2500 }, // 91 days away: only the number pairs them
    { date: "2026-09-28", reference: 0, reference2: 70900, description: "סוסון הים", type: "ח18", debit: 0, credit: 2500 },
  ] };
  const r = compareStatements(theirs, ours);
  assert.equal(r.matched.length, 1);
  assert.equal(r.matched[0].how, "amount and number");
  assert.equal(r.matched[0].ours.reference2, 70821);
  assert.equal(r.onlyOurs.length, 1);
  assert.equal(r.onlyOurs[0].reference2, 70900); // the line keeps its אסמכתא 2 for the page
});

test("events: a supplier's statement — their debit is our charge; in our books the credit is the charge", () => {
  const t = toEvents([{ date: "2026-01-05", reference: "5551", debit: 1000, credit: 0 }, { date: "2026-02-01", reference: "", debit: 0, credit: "1,000.00" }], "theirs", "supplier");
  assert.deepEqual(t.map((e) => [e.kind, e.amount]), [["charge", 1000], ["payment", 1000]]);
  const o = toEvents([{ date: "2026-01-05", reference: 5551, debit: 0, credit: 1000 }, { date: "2026-02-03", reference: 77, debit: 1000, credit: 0 }], "ours", "supplier");
  assert.deepEqual(o.map((e) => [e.kind, e.amount]), [["charge", 1000], ["payment", 1000]]);
  // a customer's statement of us: their credit is our invoice (charge)
  const c = toEvents([{ date: "2026-01-05", reference: "50077", debit: 0, credit: 1300 }], "theirs", "customer");
  assert.deepEqual(c.map((e) => e.kind), ["charge"]);
});

test("only the differences stay: missing on each side, an amount that differs, and the balance gap explained", () => {
  const theirs = {
    perspective: "supplier",
    closingBalance: 3500, // we owe them, by their card
    rows: [
      { date: "2026-01-05", reference: "5551", description: "חשבונית", debit: 1000, credit: 0 }, // matched by number
      { date: "2026-01-20", reference: "5602", description: "חשבונית", debit: 2000, credit: 0 }, // in our books with 1,900 → amount differs
      { date: "2026-02-10", reference: "5700", description: "חשבונית", debit: 1500, credit: 0 }, // missing in our books
      { date: "2026-02-15", reference: "", description: "תשלום", debit: 0, credit: 1000 }, // matched by amount + date
    ],
  };
  const ours = {
    closingBalance: -1400, // credit balance 1,400 = we owe 1,400 in our books (2,900 charged − 1,500 paid)
    lines: [
      { date: "2026-01-05", reference: 5551, description: "מיט", type: "ח18", debit: 0, credit: 1000 },
      { date: "2026-01-22", reference: 5602, description: "מיט", type: "ח18", debit: 0, credit: 1900 },
      { date: "2026-02-13", reference: 0, description: "העברה", type: "תש", debit: 1000, credit: 0 },
      { date: "2026-02-20", reference: 0, description: "העברה", type: "תש", debit: 500, credit: 0 }, // only in our books
    ],
  };
  const r = compareStatements(theirs, ours);
  assert.equal(r.counts.matched, 2);
  assert.deepEqual(r.onlyTheirs.map((x) => [x.reference, x.kind, x.amount]), [["5700", "charge", 1500]]);
  assert.deepEqual(r.onlyOurs.map((x) => [x.kind, x.amount]), [["payment", 500]]);
  assert.equal(r.amountDiffers.length, 1);
  assert.equal(r.amountDiffers[0].difference, 100);
  // their 3,500 − our 1,400 = 2,100: their extra charge 1,500 + our extra payment 500 + the 100 of the amount that differs
  assert.deepEqual(r.balance, { theirs: 3500, ours: 1400, difference: 2100, explainedByDifferences: 2100, unexplained: 0 });
  assert.equal(r.matchedHow["amount and number"], 1);
});

test("a one-off amount matches across a long gap; a recurring amount does not", () => {
  const theirs = { perspective: "supplier", rows: [{ date: "2025-09-01", reference: "", debit: 500, credit: 0 }, { date: "2026-03-01", reference: "", debit: 14000, credit: 0 }, { date: "2026-09-01", reference: "", debit: 14000, credit: 0 }] };
  const ours = { lines: [{ date: "2026-09-01", reference: 0, debit: 0, credit: 500 }, { date: "2026-03-05", reference: 0, debit: 0, credit: 14000 }, { date: "2026-01-05", reference: 0, debit: 0, credit: 14000 }] };
  const r = compareStatements(theirs, ours);
  assert.equal(r.counts.matched, 2);
  assert.deepEqual(r.onlyTheirs.map((x) => x.date), ["2026-09-01"]);
  assert.deepEqual(r.onlyOurs.map((x) => x.date), ["2026-01-05"]);
});

test("the matched pairs are returned too, with how they matched (the התאמת כרטסות page's common section)", () => {
  const theirs = { perspective: "supplier", rows: [
    { date: "2026-01-05", reference: "1001", description: "invoice", debit: 1000, credit: 0 },
    { date: "2026-02-10", reference: "", description: "payment", debit: 0, credit: 1000 },
    { date: "2026-03-01", reference: "1003", description: "invoice", debit: 300, credit: 0 },
  ] };
  const ours = { lines: [
    { date: "2026-01-06", reference: "1001", description: "inv", debit: 0, credit: 1000 },
    { date: "2026-02-12", reference: "77", description: "cheque", debit: 1000, credit: 0 },
  ], openingBalance: 0, closingBalance: 0 };
  const r = compareStatements(theirs, ours);
  assert.equal(r.matched.length, 2);
  assert.equal(r.matched[0].how, "amount and number");
  assert.deepEqual(r.matched[0].theirs, { date: "2026-01-05", reference: "1001", description: "invoice", kind: "charge", amount: 1000 });
  assert.equal(r.matched[0].ours.date, "2026-01-06");
  assert.equal(r.matched[1].how, "amount and date (45 days)");
  assert.deepEqual(r.totals.matched, { charges: 1000, payments: 1000 });
  assert.equal(r.onlyTheirs.length, 1);
  assert.equal(r.counts.matched, 2);
});
