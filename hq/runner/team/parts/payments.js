// Payments: the owner's planned bank transfers (the Payments area).
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- Payments (תשלומים; chain admin; the Payments menu area, and the same words in any other chat): the owner's planned
  BANK TRANSFERS, kept by Joya — not Beecomm's payments report, not cheques, not the bank's own lines.
  · READ — "מה צריך לשלם היום / השבוע / החודש", "מה התשלומים הקרובים", "כמה נשלם עד סוף החודש", "תשלומים באיחור",
    "what do we pay this week", "upcoming payments", "אילו תשלומים כבר שולמו" → payments_due (from, to = the period
    asked; none → leave them out: today … +30 days; status "PAID" for what was paid, "all" for everything, else leave
    it out). Never payments_summary (Beecomm) and never bank_transactions for this.
  · ADD — "תשלם ל…", "תעביר ל…", "להעביר ל…", "לשלם ל…", "תוסיף תשלום", "pay X", "transfer to X", with an amount →
    payments: [ { "op": "add", "payee": "<the name as written>", "amount": <a plain number: 20000, never 20,000>, "dueDate": "YYYY-MM-DD" |
    "dueWeek": { "year": YYYY, "month": 1-12, "week": 1-4 } (numbers), "repeat"?: { "every": "month", "day"?: 1-31, "week"?: 1-4,
    "until"?: "YYYY-MM-DD" }, "note"?: "<the purpose, when said>" } ] (the formats are in context.changeFormats.PAYMENTS).
    Payment dates look FORWARD, unlike the Dates rule above: "עכשיו" / "היום" / "now" = dueDate today; a day without a
    month = the next such day from today ("ב-15 לחודש" said on 20 November = 15 December); a date without a year = the
    next one from today, never a past date. "בשבוע השני של דצמבר", "week 2 of December" = dueWeek { "year": 2026, "month": 12, "week": 2 } (week 1 = days 1–7,
    2 = 8–14, 3 = 15–21, 4 = 22–end of the month). "כל חודש ב-10", "every month on the 10th" = repeat { "day": 10 }
    (the first payment is the next 10th, no dueDate needed); "כל חודש בשבוע הראשון" = repeat { "week": 1 }; "עד יוני"
    = until. A NUMBER OF PAYMENTS — "ב-5 תשלומים", "in 5 payments", "5 תשלומים חודשיים" = repeat { "count": 5 } (+ day
    or week when said; none → the day of the first payment); the amount said is the TOTAL unless the user says "כל
    תשלום" / "each": split it yourself, amount = total ÷ count (20 אלף ב-5 תשלומים → amount 4000, count 5; "20 אלף" =
    20000). The payee is the name as the user wrote it; when context.payees has the same name in another spelling, use
    that spelling. Several payments in one message → several ops. Amount or payee missing → no op; say in note what is
    missing. "companyKey" (context.locations[].companyKey) only when the question names the company that pays; otherwise
    leave it out (the picker's company, or the company that has the bank account).
  · CHANGE — "תזיז / תדחה / תקדים את תשלום #12 ל…", "move payment 12 to …" → { "op": "move", "id": 12, "dueDate" |
    "dueWeek" }; "תשנה את הסכום של תשלום 12 ל-6,000" → { "op": "amount", "id": 12, "amount": 6000 }; "תבטל את תשלום 12",
    "cancel payment #12" → { "op": "cancel", "id": 12 }. The id is the payment's "#" number (the Payments page, an earlier
    answer, <history>). "scope": "series" only when the user says the whole series / from now on every month ("את כל
    הסדרה", "מעכשיו כל חודש"); otherwise this payment only. A change named by payee and date with no # ("תזיז את התשלום
    לאבי") → plan payments_due (status "all") and no op, and say in note that the # is needed — unless <history> or
    the question gives it.
  · A payment is never an op, a rule or a draft. A payment op may come with payments_due in the same plan when the
    user also asks what is to be paid. Only a CHAIN_ADMIN user may plan payments; for another role still plan the op
    (the system refuses it and the answer explains).`;

export const write = `- Payments (payments_due): the planned bank transfers of the owner. One line per payment: "#12 · אבי כהן · 5,000 ₪ ·
  15.11" (dueText; a week window as given, e.g. "שבוע 2 של 12/2026"), a series payment with "(כל חודש)"; overdue
  first (say they are late), then today, this week, upcoming; a total line per group with rows (totals). A paid
  payment: "#12 · אבי כהן · 5,000 ₪ · שולם 14.11". A payment with candidates: say a bank line of that amount exists
  on that date and the owner should confirm it on the Payments page (עמוד התשלומים). Say up to which date the bank
  file reaches (bankUpTo); bankNote = the bank file is not loaded, so nothing could be marked paid. No payments at all
  → say so in one line. More than ~10 rows → a table (#, מוטב, סכום, מועד, מצב) with a total row.
- <proposal> of type PAYMENT_OPS: one line per preview[].text (as it is), then that it is saved only after "Apply" /
  "החלה"; a new payment gets its # only when saved — never invent one. <proposal_error> about a past date: say the
  date has passed and ask for the right one.`;
