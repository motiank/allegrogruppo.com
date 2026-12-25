// Tests of the "bank moves missing from our books" rules (shared/bankMissingMatch.js) and the moves they export through
// admin/server/modules/hashavshevetMoves.js. No database.   node --test scripts/test_bank_missing.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { candidatesFor, matchAll, bankLineMoves, referenceMatch, amountMatch, refDigits, RULES } from "../shared/bankMissingMatch.js";
import { movesWorkbook, movesMovein } from "../admin/server/modules/hashavshevetMoves.js";

const require = createRequire(import.meta.url);
const ExcelJS = require("exceljs");

const BANK = [
  // a transfer out, card known, bank reference holds the supplier's invoice number
  { bankLineId: 1, date: "2026-10-05", reference: "45270822", details: "העברה לספק", amount: -4720, payee: 'חצרי א.ב ארזים בע"מ', counterAccount: "500084", counterName: "חצרי" },
  // money in, no card, reference 0
  { bankLineId: 2, date: "2026-10-12", reference: "0", details: "זיכוי מקס", amount: 15000.5, counterAccount: null },
  // a cheque paid by the bank, matches an open cheque
  { bankLineId: 3, date: "2026-10-20", reference: "17556", details: "שיק", amount: -6221.3, payee: "יקבי רמת הגולן", counterAccount: "500207" },
  // nothing fits
  { bankLineId: 4, date: "2026-10-25", reference: "99", details: "עמלה", amount: -35, counterAccount: "600010" },
];
const BOOK = [
  { lineId: 11, transId: 901, date: "2026-10-03", reference: "0", reference2: "70822", description: "חשבונית", counterAccount: "500084", counterName: "חצרי", amount: -4720 },
  { lineId: 12, transId: 902, date: "2026-10-04", reference: "7", reference2: null, description: "אחר", counterAccount: "500999", counterName: "מישהו", amount: -4800 },
  { lineId: 13, transId: 903, date: "2026-11-30", reference: "70822", reference2: null, description: "מאוחר מדי", counterAccount: "500084", counterName: "חצרי", amount: -4720 },
  { lineId: 14, transId: 904, date: "2026-10-12", reference: "0", reference2: null, description: "תקבול מקס", counterAccount: "300002", counterName: "מקס", amount: 15000 },
  { lineId: 15, transId: 905, date: "2026-10-12", reference: "0", reference2: null, description: "תקבול מקס – הפוך", counterAccount: "300002", counterName: "מקס", amount: -15000 },
  { lineId: 16, transId: 906, date: "2026-10-18", reference: "17556", reference2: null, description: "שיק 17556 – יקבי רמת הגולן", counterAccount: "500207", counterName: "יקבי רמת הגולן", amount: -6221.3, kind: "cheque", chequeNo: "17556" },
];

test("the rules: reference digits, the book reference inside the bank one, the sum within 5% with the same sign", () => {
  assert.equal(refDigits("000452606556"), "452606556");
  assert.equal(refDigits("0"), "");
  assert.deepEqual(referenceMatch("45270822", "0", "70822"), { how: "part", field: "reference2" });
  assert.deepEqual(referenceMatch("17556", "17556"), { how: "same", field: "reference" });
  assert.equal(referenceMatch("17556", "56"), null, "two digits are too short to count as a part");
  assert.equal(referenceMatch("0", "17556"), null, "a bank reference 0 says nothing");
  assert.deepEqual(amountMatch(-4720, -4720), { how: "same", diff: 0, pct: 0 });
  assert.deepEqual(amountMatch(-4720, -4800), { how: "close", diff: -80, pct: 1.69 });
  assert.equal(amountMatch(-4720, -5000), null, "5.9% is too far");
  assert.equal(amountMatch(-4720, 4720), null, "the signs must agree");
});

test("candidatesFor: sum and date required; card and reference list first; the score and the reasons", () => {
  const c1 = candidatesFor(BANK[0], BOOK);
  assert.deepEqual(c1.map((x) => x.lineId), [11, 12], "the November line is outside ±14 days");
  assert.equal(c1[0].match.card, true);
  assert.deepEqual(c1[0].match.reference, { how: "part", field: "reference2" });
  assert.deepEqual(c1[0].match.why, ["card", "reference_part", "amount", "days"]);
  assert.equal(c1[0].match.strong, true);
  assert.equal(c1[1].match.strong, false, "sum and date only");
  assert.deepEqual(c1[1].match.why, ["amount_close", "days"]);
  const c2 = candidatesFor(BANK[1], BOOK);
  assert.deepEqual(c2.map((x) => x.lineId), [14], "the opposite sign is not a candidate; 15000 vs 15000.5 is close");
  assert.equal(c2[0].match.amount.how, "close");
  assert.equal(c2[0].match.days, 0);
  const c3 = candidatesFor(BANK[2], BOOK);
  assert.deepEqual([c3.length, c3[0].lineId, c3[0].match.strong, c3[0].match.reference.how], [1, 16, true, "same"]);
  assert.deepEqual(candidatesFor(BANK[3], BOOK), []);
  // the shared employees card: the same card on both sides is a weak sign only, not a strong candidate
  const emp = candidatesFor({ bankLineId: 9, date: "2026-09-02", reference: "19280", amount: -574, counterAccount: "450001" }, [{ lineId: 21, date: "2026-09-10", reference: "17073", amount: -551, counterAccount: "450001" }], RULES, { sharedCards: new Set(["450001"]) });
  assert.deepEqual([emp.length, emp[0].match.card, emp[0].match.cardShared, emp[0].match.strong, emp[0].match.why], [1, false, true, false, ["card_shared", "amount_close", "days"]]);
  assert.equal(candidatesFor({ bankLineId: 9, date: "2026-09-02", reference: "19280", amount: -574, counterAccount: "450001" }, [{ lineId: 21, date: "2026-09-10", reference: "17073", amount: -551, counterAccount: "450001" }])[0].match.strong, true, "without the shared list it is a plain card match");
});

test("matchAll: every bank line with its candidates and the summary counts", () => {
  const { rows, summary } = matchAll(BANK, BOOK);
  assert.deepEqual(rows.map((r) => r.candidateCount), [2, 1, 1, 0]);
  assert.deepEqual([summary.bank, summary.book, summary.strong, summary.weak, summary.none, summary.noCard], [4, 6, 2, 1, 1, 1]);
  assert.equal(summary.bankTotal, Math.round((-4720 + 15000.5 - 6221.3 - 35) * 100) / 100);
  assert.equal(summary.rules, RULES);
});

test("bankLineMoves: money out = debit the card, credit the bank; money in the other way; the bank reference and day; a typed card; no card = skipped", () => {
  const { moves, skipped } = bankLineMoves(BANK, { bankAccount: "110011", cards: { 2: "300002" } });
  assert.equal(moves.length, 4);
  assert.deepEqual(skipped, []);
  const [m1, m2, m3] = moves;
  assert.deepEqual([m1.debit, m1.debitAmount, m1.credit, m1.creditAmount, m1.reference, m1.valueDate, m1.refDate, m1.direction], ["500084", 4720, "110011", 4720, "45270822", "2026-10-05", "2026-10-05", "out"]);
  assert.equal(m1.details2, 'חצרי א.ב ארזים בע"מ');
  assert.deepEqual([m2.debit, m2.credit, m2.debitAmount, m2.reference, m2.direction, m2.card, m2.cardTyped], ["110011", "300002", 15000.5, "", "in", "300002", true]);
  assert.equal(m3.description, "שיק");
  // without the typed card the money-in line is skipped with the reason; a card equal to the bank account is refused
  const r = bankLineMoves(BANK.slice(1, 2), { bankAccount: "110011" });
  assert.deepEqual([r.moves.length, r.skipped[0].bankLineId, r.skipped[0].reason.startsWith("no card")], [0, 2, true]);
  assert.equal(bankLineMoves(BANK.slice(0, 1), { bankAccount: "110011", cards: { 1: "110011" } }).skipped[0].reason, "the card is the bank account itself");
  assert.throws(() => bankLineMoves(BANK, {}), /bankAccount/);
});

test("the import files: the Excel with Hashavshevet's headers, balanced rows and the given help text; movein refuses a long reference", async () => {
  const { moves } = bankLineMoves(BANK, { bankAccount: "110011", cards: { 2: "300002" } });
  const buf = await movesWorkbook(moves, { company: "Pastalina", account: "110011", today: "2026-12-25", help: { intro: "INTRO-X", what: "WHAT-X", note: "NOTE-X" } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet("תנועות");
  assert.deepEqual(ws.getRow(1).values.slice(1), ["TransType", "Reference", "Reference2", "DueDate", "ValueDate", "Description", "DebID1", "DebsuF1", "CredID1", "CredsuF1", "DET2"]);
  const r2 = ws.getRow(2).values.slice(1);
  assert.deepEqual([r2[1], r2[3], r2[6], r2[7], r2[8], r2[9]], ["45270822", "05/10/2026", "500084", 4720, "110011", 4720]);
  assert.equal(ws.rowCount, 5);
  const help = wb.getWorksheet("הסבר").getColumn(1).values.filter(Boolean).join("\n");
  assert.ok(help.includes("INTRO-X") && help.includes("WHAT-X") && help.includes("NOTE-X"), "the help lines given are used");
  assert.ok(!help.includes("סטורנו"), "the cheque-reversal text is not there");
  assert.throws(() => movesMovein(moves), /more than 5 digits/);
  const short = movesMovein(moves.filter((m) => m.reference.length <= 5));
  assert.equal(short.length, 3 * 90, "three 88-character records + CRLF");
});
