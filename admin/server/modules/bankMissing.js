// Bank moves missing from our books — the reconciliation tool of Joya HQ (owner 2026-12-25: "two boxes side by side: on the
// right every bank move without a match number — date, entity, card, reference, sum, a checkbox; a click fills the left box
// with the book moves that are candidates for the reconciliation (same card, same reference or the book reference inside the
// bank one, the sum identical or ±5%, the date ±2 weeks); when there is no candidate the user ticks the line, and the ticked
// lines are exported as Hashavshevet moves to import, which the automatic reconciliation then matches").
//
// Data = the detailed bank reconciliation report (bankRecon.js, read only): section 1 (the open bank lines with the payee
// and the suggested card) and the open book side — section 2 plus the open cheques of 3ב / 3ג as book lines (a bank cheque
// line's natural match). The rules are pure, in shared/bankMissingMatch.js. Finance API: GET /finance/bank/missing and
// POST /finance/bank/missing/export (financeApi.js Router). Nothing is stored.
import { buildBankReconReport, resolveParams } from "./bankRecon.js";
import { matchAll, bankLineMoves, RULES } from "../../../shared/bankMissingMatch.js";
import { movesWorkbook, movesMovein } from "./hashavshevetMoves.js";
import { badRequest } from "./localApi.js";
import { today } from "./financeApi.js";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** The open cheques (3ב + 3ג) as book lines: reference = the cheque number, date = the cheque's date, the payee's card. */
function chequeBookLines(report) {
  return [...(report.chequesOpen || []), ...(report.chequesStale || [])]
    .filter((x) => x.lineId != null)
    .map((x) => ({
      lineId: x.lineId, transId: x.transId, year: null, date: x.dueDate || x.issueDate, reference: x.chequeNo, reference2: null, type: null,
      description: `שיק ${x.chequeNo}${x.payee ? ` – ${x.payee}` : ""}`, counterAccount: x.counterAccount ?? null, counterName: x.counterName ?? x.payee ?? null,
      amount: round2(x.amount), posted: x.posted, chequeId: x.chequeId, chequeNo: x.chequeNo, chequeStatus: x.status, kind: "cheque",
      ...(x.counterEmployee ? { counterEmployee: true } : {}),
    }));
}

/**
 * { company, account, from, to } → { company, account, from, to, dataUpTo, lastSync, rules, summary, bank: [...], book: [...] }.
 * `bank` = the open bank lines dated from `from` to `to` (the report's section 1 of the period; `older` rows left out), each with
 * `candidates` (shared/bankMissingMatch.js) drawn from every open book line as of `to`; `book` = those book lines (the page needs
 * them for the counts only — the candidates carry their own copy).
 */
export async function buildBankMissing(query = {}) {
  const report = await buildBankReconReport({ company: query.company, account: query.account, from: query.from, to: query.to });
  const bank = (report.bankOpen || []).filter((x) => !x.older && !x.noise).map((x) => ({
    bankLineId: x.bankLineId, year: x.year, date: x.date, reference: x.reference, details: x.details, amount: x.amount, ageDays: x.ageDays, kind: x.kind,
    payee: x.payee ?? null, payeeSource: x.payeeSource ?? null, payeeRole: x.payeeRole ?? null, imageId: x.imageId ?? null, image: x.image ?? null,
    counterAccount: x.counterAccount ?? null, counterName: x.counterName ?? null, counterSource: x.counterSource ?? null, counterBasis: x.counterBasis ?? null,
    ...(x.counterEmployee ? { counterEmployee: true } : {}),
  }));
  const book = [
    ...(report.bookOpen || []).filter((x) => !x.noise).map((x) => ({
      lineId: x.lineId, transId: x.transId, year: x.year, date: x.date, reference: x.reference, reference2: x.reference2 ?? null, type: x.type, description: x.description,
      counterAccount: x.counterAccount ?? null, counterName: x.counterName ?? null, amount: x.amount, posted: x.posted, batch: x.batch, chequeId: x.chequeId ?? null, kind: x.kind,
      ...(x.counterEmployee ? { counterEmployee: true } : {}),
    })),
    ...chequeBookLines(report),
  ];
  // the one employees card is shared by every employee: the same card on both sides is a weak sign there (card_shared)
  const sharedCards = new Set(report.employees?.account ? [String(report.employees.account)] : []);
  const { rows, summary } = matchAll(bank, book, RULES, { sharedCards });
  const noiseLeftOut = (report.bankOpen || []).filter((x) => !x.older && x.noise).length;
  return {
    company: report.company, account: report.account, from: report.from, to: report.to, dataUpTo: report.dataUpTo, lastSync: report.lastSync,
    employees: report.employees, rules: RULES,
    summary: { ...summary, olderLeftOut: (report.bankOpen || []).filter((x) => x.older).length, noiseLeftOut, bookOpen: (report.bookOpen || []).length, chequesOpen: book.length - (report.bookOpen || []).filter((x) => !x.noise).length },
    bank: rows, book,
  };
}

/**
 * The Hashavshevet import file of the chosen bank lines: body = { company, account, from, to, ids: [bankLineId], cards: { bankLineId:
 * accountKey }, format: "xlsx" | "movein" }. Only lines that are open in the report can be exported.
 * @returns {Promise<{ buffer, fileName, contentType, moves, skipped }>}
 */
export async function exportBankMissing(body = {}) {
  const format = String(body.format || "xlsx");
  if (!["xlsx", "movein"].includes(format)) throw badRequest("format must be xlsx or movein");
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))];
  if (!ids.length) throw badRequest("no bank lines were chosen");
  const data = await buildBankMissing({ company: body.company, account: body.account, from: body.from, to: body.to });
  const byId = new Map(data.bank.map((x) => [String(x.bankLineId), x]));
  const chosen = ids.map((id) => byId.get(id)).filter(Boolean);
  const unknown = ids.filter((id) => !byId.has(id));
  if (!chosen.length) throw badRequest(`none of the chosen lines is an open bank line of the period (${unknown.join(", ")})`);
  const { moves, skipped } = bankLineMoves(chosen, { bankAccount: data.account.key, cards: body.cards || {} });
  for (const id of unknown) skipped.push({ bankLineId: id, reason: "not an open bank line of the period" });
  if (!moves.length) throw badRequest(`nothing to export: ${skipped.map((s) => `${s.bankLineId}: ${s.reason}`).join("; ")}`);
  const todayIso = today();
  const { company } = await resolveParams({ company: body.company, account: body.account });
  const stem = `hashavshevet_bank_moves_${data.account.key}_${todayIso}`;
  if (format === "movein") return { buffer: movesMovein(moves), fileName: "movein.dat", contentType: "application/octet-stream", moves: moves.length, skipped };
  const help = {
    intro: `${moves.length} תנועות יומן לרישום תנועות בנק שאין להן רישום בספרים (חשבון בנק ${data.account.key}): כסף שיצא – חובה לכרטסת, זכות לבנק; כסף שנכנס – חובה לבנק, זכות לכרטסת. האסמכתא ותאריך הערך הם של שורת הבנק, כך שההתאמה האוטומטית בחשבשבת תזהה אותן.`,
    what: "מה התנועה עושה: רושמת בספרים את תנועת הבנק על הכרטסת שנבחרה בכלי \"תנועות בנק חסרות בספרים\" ב-Joya. אחרי הקליטה מריצים התאמת בנק אוטומטית – האסמכתא, הסכום והתאריך זהים לשורת הבנק.",
    note: "שימו לב: כרטסת שהוקלדה ידנית בכלי מסומנת בעמודת DET2 עם שם המוטב; בדקו אותה מול חשבשבת לפני הקליטה.",
  };
  return { buffer: await movesWorkbook(moves, { company: company.name || company.code, account: data.account.key, today: todayIso, help }), fileName: `${stem}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", moves: moves.length, skipped };
}
