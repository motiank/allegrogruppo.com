// The "bank moves missing from our books" tool (owner 2026-12-25): the open bank lines of one account (the report's
// section 1 — no match number in Hashavshevet) and, for each, the open book lines that could be its match, so the
// bookkeeper either matches them in Hashavshevet or exports the bank line as a journal move to import.
//
// The owner's rule for a candidate: the card (כרטסת) is identical; the reference numbers are identical or the book
// reference is part of the bank reference; the sum is identical or very close (±5%); the date is within ±2 weeks.
// Here: the SUM and the DATE are required (a line outside both is never a candidate); the card and the reference
// are strengths — a candidate that has them is listed first with a score, one that has neither is still shown, because
// a bank line often has no card yet and a transfer's bank reference says nothing. `why` names what agrees. A card that
// many parties share (the one employees card, finance_map employees.account) is a weak sign only (`card_shared`): two
// salaries on the same card are not the same payment.
//
// Pure functions, no I/O: used by admin/server/modules/bankMissing.js and tested without a database
// (scripts/test_bank_missing.js). Signs: money into the bank is plus on both sides (bankRecon.js).

export const RULES = { amountPct: 5, days: 14, minRefDigits: 3 };

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v == null || v === "" ? 0 : Number(v) || 0);
export const daysBetween = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);

/** The digits of a reference without leading zeros; "" when there are none or it is 0. */
export function refDigits(v) {
  const d = String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return d;
}

/** The reference rule: identical digits, or the book reference (≥ minRefDigits digits) is part of the bank reference. */
export function referenceMatch(bankRef, bookRef, bookRef2 = null, { minRefDigits = RULES.minRefDigits } = {}) {
  const bank = refDigits(bankRef);
  if (!bank) return null;
  for (const [field, raw] of [["reference", bookRef], ["reference2", bookRef2]]) {
    const book = refDigits(raw);
    if (!book) continue;
    if (book === bank) return { how: "same", field };
    if (book.length >= minRefDigits && bank.includes(book)) return { how: "part", field };
  }
  return null;
}

/** The sum rule: identical (to the agora) or within ±amountPct of the bank amount; the signs must agree. */
export function amountMatch(bankAmount, bookAmount, { amountPct = RULES.amountPct } = {}) {
  const a = num(bankAmount), b = num(bookAmount);
  if (!a || !b || Math.sign(a) !== Math.sign(b)) return null;
  const diff = round2(Math.abs(a - b));
  if (diff < 0.005) return { how: "same", diff: 0, pct: 0 };
  const pct = round2((diff / Math.abs(a)) * 100);
  if (pct <= amountPct) return { how: "close", diff: round2(b - a), pct };
  return null;
}

/**
 * The candidates of one bank line among the open book lines, best first.
 * bank: { bankLineId, date, reference, amount (signed), counterAccount? }
 * book: [{ lineId, date, reference, reference2, amount (signed), counterAccount, ... }]
 * → [{ ...bookLine, match: { score, card, reference: { how, field } | null, amount: { how, diff, pct }, days, why: [...] } }]
 */
export function candidatesFor(bank, bookLines, rules = RULES, { sharedCards = null } = {}) {
  const out = [];
  const bankCard = bank.counterAccount == null || bank.counterAccount === "" ? null : String(bank.counterAccount);
  const shared = Boolean(bankCard && sharedCards && (sharedCards.has ? sharedCards.has(bankCard) : [].concat(sharedCards).map(String).includes(bankCard)));
  for (const line of bookLines || []) {
    const amount = amountMatch(bank.amount, line.amount, rules);
    if (!amount) continue;
    if (!bank.date || !line.date) continue;
    const days = daysBetween(bank.date, line.date);
    if (Math.abs(days) > rules.days) continue;
    const sameCard = Boolean(bankCard && line.counterAccount != null && String(line.counterAccount) === bankCard);
    const card = sameCard && !shared;
    const cardShared = sameCard && shared;
    const reference = referenceMatch(bank.reference, line.reference, line.reference2, rules);
    // the score: the card and the reference weigh most, an identical sum next, then the closeness of the date
    const score = (card ? 40 : cardShared ? 10 : 0) + (reference ? (reference.how === "same" ? 30 : 20) : 0) + (amount.how === "same" ? 20 : 10) + Math.max(0, 10 - Math.abs(days));
    const why = [];
    if (card) why.push("card");
    if (cardShared) why.push("card_shared");
    if (reference) why.push(reference.how === "same" ? "reference" : "reference_part");
    why.push(amount.how === "same" ? "amount" : "amount_close");
    why.push(days === 0 ? "same_day" : "days");
    out.push({ ...line, match: { score, card, cardShared, reference, amount, days, why, strong: card || Boolean(reference) } });
  }
  out.sort((x, y) => y.match.score - x.match.score || Math.abs(x.match.days) - Math.abs(y.match.days) || String(x.date).localeCompare(String(y.date)));
  return out;
}

/** Every bank line with its candidates; `summary` counts the lines with a strong, a weak or no candidate. */
export function matchAll(bankLines, bookLines, rules = RULES, opts = {}) {
  const rows = (bankLines || []).map((b) => {
    const candidates = candidatesFor(b, bookLines, rules, opts);
    return { ...b, candidates, candidateCount: candidates.length, best: candidates[0]?.match || null };
  });
  const summary = {
    bank: rows.length, bankTotal: round2(rows.reduce((s, r) => s + num(r.amount), 0)),
    book: (bookLines || []).length,
    strong: rows.filter((r) => r.best?.strong).length,
    weak: rows.filter((r) => r.best && !r.best.strong).length,
    none: rows.filter((r) => !r.best).length,
    noCard: rows.filter((r) => !r.counterAccount).length,
    rules,
  };
  return { rows, summary };
}

/**
 * The journal moves that book the chosen bank lines (hashavshevetMoves.js writes the file). Money OUT: debit the card,
 * credit the bank; money IN: debit the bank, credit the card. Reference = the bank line's reference, both dates = the bank
 * day, so Hashavshevet's automatic bank reconciliation pairs the move with the bank line. `cards[bankLineId]` = a card the
 * user typed for a line without one (or to replace the suggested one). A line without a card is skipped, with the reason.
 * @returns {{ moves: object[], skipped: Array<{ bankLineId, reason }> }}
 */
export function bankLineMoves(lines, { bankAccount, cards = {} } = {}) {
  const moves = [];
  const skipped = [];
  if (!bankAccount) throw new Error("bankAccount is required");
  for (const l of lines || []) {
    const typed = cards[l.bankLineId] ?? cards[String(l.bankLineId)];
    const card = refDigits(typed) ? String(typed).trim() : l.counterAccount ? String(l.counterAccount) : null;
    if (!card) { skipped.push({ bankLineId: l.bankLineId, reason: "no card (כרטסת) for this line" }); continue; }
    if (card === String(bankAccount)) { skipped.push({ bankLineId: l.bankLineId, reason: "the card is the bank account itself" }); continue; }
    const amount = round2(Math.abs(num(l.amount)));
    if (!amount) { skipped.push({ bankLineId: l.bankLineId, reason: "amount is 0" }); continue; }
    if (!l.date) { skipped.push({ bankLineId: l.bankLineId, reason: "no date" }); continue; }
    const out = num(l.amount) < 0;
    const name = l.payee || l.counterName || "";
    const details = String(l.details || "").trim();
    moves.push({
      bankLineId: l.bankLineId, payee: name, bankText: details,
      transType: "", reference: refDigits(l.reference) || "", reference2: "", refDate: l.date, valueDate: l.date,
      debit: out ? card : String(bankAccount), debitAmount: amount, credit: out ? String(bankAccount) : card, creditAmount: amount,
      description: (details || (out ? "תשלום" : "תקבול")).slice(0, 50), details2: name,
      direction: out ? "out" : "in", card, cardTyped: Boolean(refDigits(typed)),
    });
  }
  return { moves, skipped };
}
