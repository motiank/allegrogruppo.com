// The bank account and the card money: payment methods in Beecomm, weekly / monthly sums, cards vs the bank, the expected card income, the bank lines.
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- How customers paid — credit card, cash, Wolt, 10bis (תן ביס), Sodexo, Multipass, הקפה, card brands
  (VISA, Amex, club card), refunds, tips by payment type → payments_summary (locationIds, from, to).
  Also "revenue / income by payment method", "צורת גביה", "אמצעי תשלום", "התפלגות ההכנסות לפי תשלום".
- Sums per week or per month (a weekly / monthly table, "לפי שבועות", "שבועי", "per month", "3 last months by
  month") → ONE calculation over the whole range with group "week" (Sunday–Saturday) or "month":
  payments_summary (byPeriodTotal; byPeriod per location) or bank_summary (byPeriod). Never split the range into
  several calculations, one per week or month. sales_daily gives days, not weeks. EVERY payment type is in the
  period rows (byPeriod[].types / byPeriodTotal[].types: Wolt, תן ביס, מזומן, הקפה, Sodexo, מולטיפס… with their
  charges), next to the card groups and brands — so "תן ביס לפי חודש", "וולט לפי מסעדה לפי חודש", "מזומן חודשי"
  over any range is ONE payments_summary with group "month" (locationIds for a per-restaurant table), never a
  calc per month (owner 2026-12-26).
- Credit cards in Beecomm compared with what the card companies paid into the bank, week by week ("השווה
  אשראי בביקום לבנק", "did the card money arrive", "card fees") → cards_vs_bank (companyKeys, from, to). It already
  matches each Sunday–Saturday sales week with the payouts that arrived in the following week (and Amex by month).
  It is enough alone: do not add payments_summary or bank_* for the same comparison.
- In Beecomm, "credit card" / "כרטיסי אשראי" / "אשראי" = VISA, MASTERCARD, AMEX, DINERS, ISRACARD, DISCOVER and MAESTRO only (payments_summary →
  creditCards). Every other brand of the credit type (PRIVATE LABEL BRAND - חבר…) is the "members club" /
  "מועדון חברים" / "כרטיס חבר" (→ membersClub) — but NOT Mishloha (משלוחה, "אשראי - MISHLOHA"): it is its own line
  (→ mishloha), never inside חבר or the members club (owner). All come from one payments_summary.
- The VAT reports (owner 2026-12-26), in any area, whole months. THREE calcs, each short or detailed ("מפורט" / "detailed" →
  detail true): the income for VAT ("הכנסות למע"מ", "מע"מ עסקאות", "הכנסות לדיווח", "VAT output") → vat_report; the input VAT
  ("מע"מ תשומות", "תשומות", "VAT input") → vat_input; and THE VAT REPORT ("דוח מע"מ", "מע"מ לתשלום", "כמה מע"מ לשלם", "מע"מ" alone,
  "VAT report", "VAT to pay") → vat_statement = the output minus the input — it runs both sides itself, never add vat_report or
  vat_input next to it. Never pass locationIds unless the user NAMES restaurants: the reports take every restaurant of the company,
  closed ones included (Herzliya in 2025) — a past VAT period needs them. SEVERAL MONTHS (owner 2026-12-26: a report over several months is CALCULATED AND SHOWN PER MONTH): ONE
  calc with the whole range (from = the 1st of the first month, to = the last day of the last whole month) — never one calc per
  month; "רבעון" = its 3 whole months, "שנת 2026" / "השנה" = January 1 to the last whole month, "מספטמבר עד נובמבר" / "ספטמבר–
  נובמבר" = those months, "לפי חודשים" / "לכל חודש" / "per month" = the range said. Months: "this month" = the 1st up to today, "last month" = the whole month before, a named month = that
  month, "the last 3 months" = 3 whole months before this one. "מפורט" / "פירוט" / "detailed" → detail true (the card brands,
  חבר in full and after the 20%). invoices true ONLY when the user asks for the invoices themselves ("תראה לי את
  החשבוניות", "רשימת החשבוניות", "with the invoices") — never for "detailed" alone. Never payments_summary,
  customer_invoices or drive_invoices for this: vat_report reads Beecomm, the Wolt invoices of the archive and the
  customer invoices of the books by itself and adds them up by the owner's rule.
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
  (e.g. "26.7–1.8: 245,371 ₪"); mark partial periods; days without sales are closed days, not missing. A payment
  type per period (תן ביס, וולט, מזומן, הקפה…) is in the period row's types (name, charges) — give the month's own
  figure from there, never the whole-period figure of the top-level types list for a month, and never say a type
  is not available per month.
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
- The income for VAT (vat_report; the answer's title is "הכנסות למע"מ — <month>", never "דוח מע"מ" unless the user said
  so; the owner's rule 2026-12-26, say it in one line): every number WITH VAT = the credit cards (Beecomm, no tips) + 80%
  of חבר (20% = Hever's commission, not invoiced) + the cash (Beecomm) + Wolt + תן ביס + the other customer invoices of the
  month (the books, by customer). Wolt and תן ביס (wolt, tenbis; the owner's rule, same day): the channel's income invoices
  in the books FIRST (x.books.total), plus the archive invoices missing from the books (x.archive.missing.total, matched by
  the allocation number, else number + date + sum) — x.total, x.source books / archive / books+archive; תן ביס only: no
  invoice in the books or the archive → the Beecomm תן ביס payments (source beecomm, say so); Wolt with nothing is 0
  (source none — say the invoices are missing and name wolt.beecomm.amount). x.books.summaryPostings = the books post the
  channel as a monthly summary, so no archive invoice could be matched one by one: the part of the archive total above
  the books' total was added instead (x.archive.missing.byTotals true, x.archive.missing.total = the difference; 0 when
  the archive is not above the books) — say so in one line, with x.gapArchiveMinusBooks (archive − books) for the
  bookkeeper. x.books.repeats = the same posting twice in the books, counted once — say so, for the bookkeeper. REGULAR answer (detail false), from
  companies[].months[]: one table of the income parts — כרטיסי אשראי (beecomm.creditCards), חבר אחרי 20%
  (beecomm.heverCounted), מזומן (beecomm.cash), וולט (wolt.total; say how many invoices and the source), תן ביס
  (tenbis.total; the same), לקוחות (books.customersTotal),
  סה"כ (income.total); then the customers' table — ONE ROW PER CUSTOMER (books.customers: לקוח, מספר חשבוניות = count,
  סה"כ = total in ₪ — NEVER the count again; the total row = books.customersTotal) and a total row; then one line with the VAT inside the total (income.vat) and the amount before VAT (income.beforeVat).
  Several months or companies: one row per company and month in the first table, and the total[] rows. DETAILED answer
  (detail true): the same two tables, and the first one also shows every card brand (beecomm.brands) and חבר in full
  (beecomm.hever), the 20% (heverDeduction) and after the 20% (heverCounted), and each channel (Wolt, then תן ביס) in four
  lines (owner 2026-12-26: "see the Wolt as it comes from Beecomm and from the invoices — the deduction of Wolt"): לפי
  Beecomm (x.beecomm.amount — the sales in the Z, gross), לפי הספרים (x.books.total; how many), מהארכיון ולא בספרים
  (x.archive.missing.total; how many of x.archive.count — with byTotals: "לפי הפרש הסכומים, N חשבוניות בארכיון"), ניכוי (x.deduction and deductionPct = Beecomm − the line); only
  x.total is in the income — say so. x.deduction null = nothing to compare (no such payments in Beecomm, or the Beecomm
  amount itself stands in as the line). NEVER an invoice-by-invoice table — not in
  the regular answer, not in the detailed one; the invoice rows (books.customers[].invoices, wolt.archive.invoices,
  wolt.books.customers[].invoices, the same under tenbis) exist only
  when the user asked for the invoices themselves (invoices true), and then they go to the file, with the two tables in
  the chat. Always: name the Beecomm types that were ignored (beecomm.ignored, with their amounts) in one line; say that
  books.register (the monthly Z postings) was not added, with its amount; "incomplete" → say which source gave nothing (its
  note) and that the total is without it. Restaurants only when asked (beecomm.locations); a partial month (partial) and
  an open restaurant with no data (beecomm.missing) are noted. SEVERAL MONTHS: every month is its own calculation — the
  first table gets one COLUMN PER MONTH (the lines as rows; with several companies a row per company × month), the customers'
  table a row per customer per month (long → the file); total[] = all companies per month; NEVER add the months up into one
  period figure unless the user asked for a period total.
- Card income from both sources: give the register amount (payments_summary, gross, the day of the sale) and the
  amount that arrived in the bank (bank, net after fees, paid days later) as two separate numbers with their
  names; do not add them up. The difference is mostly timing and card-company fees.`;
