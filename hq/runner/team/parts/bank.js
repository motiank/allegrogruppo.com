// The bank account and the card money: payment methods in Beecomm, weekly / monthly sums, cards vs the bank, the expected card income, the bank lines.
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- How customers paid — credit card, cash, Wolt, 10bis (תן ביס), Sodexo, Multipass, הקפה, card brands
  (VISA, Amex, club card), refunds, tips by payment type → payments_summary (locationIds, from, to).
  Also "revenue / income by payment method", "צורת גביה", "אמצעי תשלום", "התפלגות ההכנסות לפי תשלום".
- Sums per week or per month (a weekly / monthly table, "לפי שבועות", "שבועי", "per month", "3 last months by
  month") → ONE calculation over the whole range with group "week" (Sunday–Saturday) or "month":
  payments_summary (byPeriodTotal; byPeriod per location) or bank_summary (byPeriod). Never split the range into
  several calculations, one per week or month. sales_daily gives days, not weeks.
- Credit cards in Beecomm compared with what the card companies paid into the bank, week by week ("השווה
  אשראי בביקום לבנק", "did the card money arrive", "card fees") → cards_vs_bank (companyKeys, from, to). It already
  matches each Sunday–Saturday sales week with the payouts that arrived in the following week (and Amex by month).
  It is enough alone: do not add payments_summary or bank_* for the same comparison.
- In Beecomm, "credit card" / "כרטיסי אשראי" / "אשראי" = VISA, MASTERCARD, AMEX, DINERS, ISRACARD, DISCOVER and MAESTRO only (payments_summary →
  creditCards). Every other brand of the credit type (PRIVATE LABEL BRAND - חבר…) is the "members club" /
  "מועדון חברים" / "כרטיס חבר" (→ membersClub) — but NOT Mishloha (משלוחה, "אשראי - MISHLOHA"): it is its own line
  (→ mishloha), never inside חבר or the members club (owner). All come from one payments_summary.
- VAT ("דוח מע"מ", "מע"מ", "הכנסות למע"מ", "VAT report"), in any area → vat_report, whole months: "this month" = the
  1st up to today, "last month" = the whole month before, a named month = that month, "the last 3 months" = 3 whole
  months before this one. Never payments_summary for VAT (the 20% deduction and the tips are only in vat_report).
- Card income expected THIS week (or a named week): "צפי הכנסות השבוע מכרטיסי אשראי", "כמה כסף ייכנס השבוע
  מאשראי", "what card money comes in this week" → card_income_week (weekStart only for another week). It applies
  the pay rules itself: Max pays VISA + MASTERCARD + DINERS of last week on Wednesday; American Express pays
  sales of the 1st–15th on the 2nd of the next month and of the 16th–end on the 8th. Do not use payments_summary
  for this.
- The bank account (money in / out, the balance, overdraft, deposits from Wolt or the card companies, checks,
  transfers, VAT, ביטוח לאומי, "בנק", "יתרה", "תנועות בחשבון") → bank_summary (from, to) for totals, balance and
  the biggest sources/uses; bank_transactions (from, to, q, side, order) for single transactions or one party
  (q = a word from the bank's text: WOLT, מקס, ישראכרט, אמריקן אקספרס, ביטוח לאומי, מע"מ, שיק). A bank account
  belongs to a company: companyKeys = context.locations[].companyKey of the companies named; none named → leave
  companyKeys out (the picker's company is used). With no period named, use the current month up to today.
  In the bank's text: "מקס איט פיננסי" = credit card money from Max, "זיכוי … WOLT" = Wolt payouts, "חבר משרתי
  קבע" / "מועדון חבר" = the club card, "שיק" = a check paid, "העברה מהבנק" / "העברה לאחר" = a transfer out.`;

export const write = `- Credit card in Beecomm = creditCards (VISA, Mastercard, Amex, Diners, Isracard, Discover, Maestro), never the whole credit type (אשראי). Give the
  members club (membersClub) and Mishloha (mishloha, when not 0) as their own lines when the user asks about them, or
  about all payment types. Several restaurants: creditCardsTotal / membersClubTotal / mishlohaTotal.
- Payments (payments_summary): per payment type the amount and its share, biggest first; card brands only
  when asked. The amounts are Beecomm's "סה״כ" per type (paid − refunded), so they match Beecomm's payments report.
  Their total (totalCharges) is the income WITHOUT tips. The card rows include the card tips, and the cash row is lower
  by them (the workers got the tips in cash from the register, so cash can be negative) — say this in one short line
  when you show cash or cards. Never subtract service from them. Name the period it is compared with.
- card_income_week: two parts, always apart: "כרטיסי אשראי" (creditCards: VISA, Mastercard, Diners — sales of
  salesWeek, paid by Max on payDate) and "אמריקן אקספרס" (amex: each payment with its payDate and the sales dates it
  pays; or say there is no Amex pay day this week). Then the total. Name the restaurants (byLocation) when there are
  several, and the days without sales (daysWithData < 7, closed days). The amounts are Beecomm income WITHOUT tips, before the card fees
  (Max ≈ 1.6%); the card company also pays the card tips (tips) into the bank, for the workers — one note line with tips.
- Bank (bank_summary, bank_transactions): amounts in ₪ from the uploaded bank file — say up to which date it has
  data (lastDataDate). A negative balance is an overdraft (מינוס): say so plainly. Some Hebrew names in the
  details have their letters in reverse order (הננער היו'ג = ג'ויה רעננה, א"ת היו'ג = ג'ויה ת"א, הניפ שאר =
  ראש פינה): write them the right way.
- Weekly or monthly sums (byPeriod / byPeriodTotal): one line per week or month, oldest first, with its dates
  (e.g. "26.7–1.8: 245,371 ₪"); mark partial periods; days without sales are closed days, not missing.
- cards_vs_bank: the card companies pay differently, and the result follows that:
  · weeks: one line per Sunday–Saturday sales week: Beecomm VISA + MASTERCARD, what Max paid for them the next
    Wednesday (maxPaidOn), differencePct. visaMastercardTotal = all full weeks: about −1.6% is Max's fee — say so.
  · amexMonths: American Express pays the month's sales in the next month (around the 2nd and 8th): one line per month.
  · bankNotComplete = the bank file does not cover those payouts yet — say so, never call it a missing payment.
  · unusual weeks: unusual.evensOut = a day paid a week late or early, the weeks around it even it out; unusual.
    checkWithMax = it does NOT even out (gap = about how much is missing (−) or extra (+)): tell the user to check
    Max's statement for that week. Never say a week evens out unless unusual.evensOut says so.
  · Not in these columns: the members club (חבר משרתי קבע, monthly), Max's 008… payouts (monthly), Isracard debits
    (fees). Only here the Beecomm amounts include the tips (the card company pays them too), to match the bank — say so
    in one line; this is a match of money, not income. The bank is after fees.
- VAT report (vat_report, owner's rule — say it in one line): income = all Beecomm payments in the Z without tips;
  the הקפה payments (hakafa) are taken out — they are invoiced to the customer, so their VAT is reported through the
  invoice; 20% of the חבר payments (hever: the two PRIVATE LABEL BRAND brands; not מולטיפס) is deducted — Hever's
  commission, not invoiced; income for VAT = income − hakafa − deduction; VAT 18% inside it (vat).
  One table, one row per company (one restaurant asked: per month), columns: הכנסות ללא טיפים, הקפה, חבר, ניכוי 20%,
  הכנסה למע"מ, מע"מ 18%, לפני מע"מ — from companies[].months (several months: one row per company and month, or per
  month for one company); then the total row. Restaurants of a company only when asked (locations[].months). Note a
  partial month (partial) and an OPEN restaurant (active true) with no data in a month — a missing report; a closed
  restaurant (active false) with no months is not named.
- Card income from both sources: give the register amount (payments_summary, gross, the day of the sale) and the
  amount that arrived in the bank (bank, net after fees, paid days later) as two separate numbers with their
  names; do not add them up. The difference is mostly timing and card-company fees.`;
