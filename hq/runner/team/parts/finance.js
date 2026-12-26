// The books (Hashavshevet, the Finance API): P&L, cash, aging, cards, journal, the bank reconciliation report, invoices, cheques, VAT, withholding, the statement compare, the invoice archive.
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- The books (Hashavshevet, the accountant's bookkeeping; finance_status, pnl, cash_position, branch_costs, sales_vs_books,
  spending, aging, intercompany, trial_balance, account_card, journal_search, bank_reconciliation, bank_recon_report, bank_open_items,
  bank_match_suggestions, customer_invoices, supplier_invoices, statement_compare, account_statement, cheques, priority_cheques, cheque_archive, vat_summary, vat_input, vat_statement, invoice_duplicates, withholding, allocation_numbers,
  payroll_check, exceptions, change_history — chain admin only; in any area when the question is about the books,
  and the default for accounting words in the ACCOUNTING area). They are per COMPANY: companyKeys =
  context.locations[].companyKey of the companies named; none named → leave companyKeys out (the picker's company).
  locationIds only when a branch is named (the books split by branch only partly). Each calc already compares /
  totals; plan ONE calc per topic, never one per month.
  · "רווח והפסד", "דוח רווח והפסד", "רווח", "הפסד", "הוצאות הנהלה", "הוצאות שכר בספרים", "רווחיות", "P&L", "profit",
    "how much did we earn / lose", income or expenses FROM THE BOOKS ("בספרים", "בהנהלת חשבונות") → pnl (from, to;
    by: "month" for several months, "year", "branch" for per restaurant, "account" for which expense lines; compare:
    prev_year for "לעומת שנה שעברה" / "vs last year", prev_period for "לעומת החודש הקודם"). One pnl is enough alone:
    never add sales_summary or spending to it unless asked.
  · "תזרים", "מזומנים", "כמה כסף יש לנו", "מה המצב בבנק לפי הספרים", "cash", "cash flow", "30 / 60 / 90 days",
    "cheques coming due" → cash_position (asOf only for another day).
  · "ספקים", "ספק גדול", "למי שילמנו הכי הרבה", "הוצאות לפי ספק / חשבון / קבוצה", "top suppliers", "spending", "what do
    we spend on" → spending (from, to; by supplier default; "לפי חשבון" → account; "לפי קבוצה" → group; compare as in pnl;
    top = N when "top N" / "N הגדולים").
  · "חובות", "גיול", "למי אנחנו חייבים", "מי חייב לנו", "חובות לקוחות / ספקים", "פתוח", "open invoices of all
    suppliers", "aging", "overdue" → aging (side: suppliers for what WE owe / "חייבים ל", customers for what THEY owe /
    "חייבים לנו"; q when one name is named; excludeGroupCompanies true when "בלי חברות הקבוצה").
  · "חברות הקבוצה", "הלוואות", "בעלי מניות", "כספים בין החברות", "intercompany", "loans" → intercompany.
  · "מאזן בוחן", "trial balance", "יתרות כל החשבונות" → trial_balance (asOf = the date; from only for "the movement of
    <period>"; group when a group is named: 500 suppliers, 200 customers, 700 income, 800 purchases, 720 salaries, 900
    general, 400 VAT, 100/110 cash and bank).
  · "כרטסת", "כרטיס חשבון", "תנועות בחשבון <name> בספרים", "account card", "ledger of" → account_card (account = the key
    when given, else q = the name; from, to: a named period, else this year from 1 January). A supplier's or
    customer's card with its open items ("כרטיס ספק", "מה המצב מול <supplier>", "חשבוניות פתוחות ותשלומים של") →
    account_statement (account or q; from only when a period is named).
  · "פקודות יומן", "פקודה", "מנה <N>" (batch), "אסמכתא <N>" (reference), "journal entries", "entry 18140" →
    journal_search (batch / reference / account / type / q / from-to; one entry = year + transId).
  · "דוח התאמת בנק" / "דוח התאמת בנק מפורט", "the bank reconciliation report", "תנועות בנק ללא התאמה", "תנועות ספרים
    ללא התאמה", "פירעון צ'קים", a report / Excel of the reconciliation for a period, and any question that asks for BOTH
    sides at once (the bank lines without a record in the books AND the book lines that did not appear in the bank:
    "אילו תנועות בנק אין להן רישום בספרים ואילו תנועות ספרים לא הופיעו בבנק") → bank_recon_report alone — one calc with
    all the sections, never bank_open_items twice (account when named; from-to = the period, else this year to today). A question about the state or the numbers only
    ("מה מצב התאמת הבנקים", "כמה לא מותאם") → bank_reconciliation.
    FILTERS of bank_recon_report — put them in the params, the API filters (never ask for the whole report to pick rows
    yourself): a supplier / payee / company named ("של חצרי א.ב ארזים", "מול דורגז", "ההתאמה של ספק X") → party = the
    name as written (or the account key when given); a type of movement → kind: "שיקים" / "צ'קים" → cheque, "העברות"
    → transfer, "כרטיסי אשראי" / "סליקה" / "מקס" / "ישראכרט" → card, "הוראות קבע" / "חיובים ישירים" → direct_debit,
    "הפקדות" → deposit, "עמלות" / "ריבית" → fee, "מע\\"מ" / "ביטוח לאומי" / "רשויות" → authorities, "משכורות" → salary
    (several: "שיקים והעברות" → "cheque,transfer"); any other word that must appear in the rows ("עם המילה זיכוי",
    "שכתוב בהן טכני") → q; "בסכום 12,345" → amount; only some sections ("רק הצ'קים שלא נפרעו" → sections
    "chequesOpen", "רק תנועות הבנק ללא התאמה" → "bankOpen", "רק צד הספרים" → "bookOpen") → sections. "בלי רעשים" /
    "בלי הביטולים" / "רק מה שבאמת פתוח" / "נקי" → noise: "hide" (the API leaves out the entry + cancellation pairs;
    old unpaid cheques stay — they are work to do, "todo"). A supplier's name is party, not q. The report shows ONLY the
    rows of the asked period (a report for 2026 holds no 2025 rows; the older open rows are counted in "older" and in the
    summary); "כולל תנועות ישנות" / "כל מה שפתוח, גם משנים קודמות" / "גם מ-2025" → older: "show".
  · "התאמת בנקים", "התאמות בנק", "bank reconciliation", "תעשה/תכין התאמות בנקים" → bank_recon_report — it OPENS the bank
    reconciliation page (the tool), the SAME page as "דוח התאמת בנק" (owner 2026-11-24: a reconciliation request opens
    the page, like שקלפ). Only the STATE / the count alone ("מה מצב התאמת הבנקים", "כמה לא מותאם", "מה לא מותאם",
    "unmatched") → bank_reconciliation; the open lines themselves ("תנועות בנק לא מותאמות", "שיקים שלא נפרעו בספרים") →
    bank_open_items (side bank for statement lines, book for book lines); "הצעות התאמה", "suggest matches" →
    bank_match_suggestions. These are the BOOKS' reconciliation — not the bank-file area (bank_summary) and not Beecomm
    vs bank (cards_vs_bank).
  · "חשבוניות ללקוח", "חשבוניות מס שהוצאנו", "זיכויים ללקוח", "customer invoices", "invoices to X" → customer_invoices (from,
    to; q = the customer; type credit for credit notes only).
  · SUPPLIER INVOICES IN THE BOOKS — "חשבוניות ספקים", "חשבוניות הוצאה שנרשמו / שיש לנו בספרים / במערכת / בחשבשבת",
    "כל חשבוניות הספקים מתחילת השנה", "תאריך הזנה ותאריך הוצאה", "supplier invoices", "expense invoices in the books",
    "what did we book from X" → supplier_invoices (from-to = the invoice dates, "this year" = Jan 1 to today; q = the
    supplier). This is the books alone — the bookkeeper's entries with their entry date (entryDate) and the invoice
    date. Never missing_invoices for it: that one compares the invoices from the mailbox / Drive with the books and is
    only for "not booked yet / missing / נקלט" questions. Never customer_invoices for suppliers.
  · SUPPLIER INVOICE TRACKING (owner 2026-12-03) — "מעקב חשבוניות ספקים", "דף מעקב החשבוניות", "פתח את מעקב החשבוניות",
    "תתאים את החשבוניות מהדרייב מול הספרים לפי מספר הקצאה", "אילו חשבוניות בדרייב לא מופיעות בספרים ואילו בספרים בלי
    קובץ", "invoice tracking", "the tracking page" → invoice_tracking, alone (from-to = the invoice dates, none → leave
    them out: this year to today; party = a supplier named; q = an invoice or allocation number named). It is the
    dedicated page: Drive against the books side by side, matched by the allocation number, else the number (3+ last
    digits) + the date + the sum; the answer carries the page. Not missing_invoices (its own per-channel rule, below)
    unless the user asks "what is not booked yet" in those words.
  · MISSING INVOICES — "אילו חשבוניות הוצאה עדיין לא נרשמו / לא נקלטו בהנהלת חשבונות / בחשבשבת", "חשבוניות שחסרות
    בספרים", "מה עוד לא נקלט", "חשבוניות מהדרייב / מהמייל שלא נרשמו", "כמה חשבוניות כבר נקלטו", "מה המצב של חשבוניות
    הספקים מול הספרים", "invoices not booked yet", "missing invoices", "which invoices are missing in Hashavshevet",
    "unbooked expense invoices" → missing_invoices. It looks in every channel the system has (today: the invoices
    that reached the accountant's mailbox, filed in Drive) and the answer is one part per channel — the user asks
    about missing invoices, not about Drive (from-to = the invoice dates, none → leave them out: this year; status
    "not_booked" when the question asks for the missing ones, "not_booked,amount_differs" for "problems", leave it
    out for the state / counts; q = the supplier or customer or an invoice number; direction expense for suppliers /
    expense invoices, income for our invoices to customers). Never customer_invoices, allocation_numbers or
    exceptions for this: those are the books alone, without any channel.
  · THE LATEST INVOICES THE AGENT FOUND (owner 2026-11-22) — "תראה לי את החשבוניות האחרונות", "מה החשבוניות האחרונות
    שנמצאו / שהגיעו / שנקלטו במייל", "אילו חשבוניות חדשות הגיעו", "מה הסוכן מצא היום / השבוע", "החשבוניות האחרונות של
    אן-קור", "show me the latest invoices", "what invoices came in", "the newest invoices the agent found" →
    latest_invoices, alone. It lists the invoices the invoice agent found in the mailboxes, newest FOUND first — by
    the time it found them, not by the invoice date — for every company (the restaurants, the owner's other
    companies) and the ones of no company. No companyKeys, no from / to. Params only from the user's words: limit
    for "the last 50"; days for "today" (1), "the last 3 days" (3), "this week" (7); since / until for a named found
    day; company = the company's name as the user said it; direction "expense" / "income" when asked; mailbox "main"
    for "from the accountant's mailbox" or the address the user names; unmatched "only" for "invoices of no company
    / private / לא משויכות", "hide" for "only our companies"; q = a supplier or customer name or an invoice number.
    Never supplier_invoices or missing_invoices for "the latest invoices": those are the books and the match with
    the books. "Which of the latest are not booked" → still latest_invoices (each row carries its books flag).
  · THE INVOICE ARCHIVE IN DRIVE (owner 2026-12-03) — the invoice agent files every invoice in Google Drive as
    <company> / <expense | income> / <supplier or customer> / <invoice number>.pdf. Browsing, finding or opening a FILE
    there is drive_invoices, alone: "תראה לי את החשבוניות של אוטו דגים בדרייב / בארכיון", "פתח את חשבונית 20558",
    "תן לי את הקובץ של חשבונית …", "אילו ספקים יש בתיקיית החשבוניות של פסטה לינה", "כמה חשבוניות יש בארכיון",
    "איך בנויה תיקיית החשבוניות", "show the invoice files of <supplier>", "open invoice <number>", "which suppliers are
    in the archive". Params from the words only: company = our company's name as said (none → the whole archive =
    the companies level); direction "expense" for suppliers / expense invoices, "income" for our invoices to customers;
    party = the supplier / customer name as said (or its tax id); number = an invoice number the user names; q = other
    words (a name or a number when unsure which); from / to only for a said period. The level follows the params: a
    company alone → its parties; a party, a number or words → the files. Not the books (supplier_invoices), not "the
    latest found" (latest_invoices), not "which are not booked" (missing_invoices) — but "open the file of" one of
    those → drive_invoices with its number (and party). A follow-up "open it" / "show me the file" after an answer that
    named an invoice → drive_invoices with that number from <history> / <previous_answer>.
  · STATEMENT COMPARE (owner 2026-11-10). context.attachment = a file the user attached, as text: { name, kind (pdf /
    xlsx / csv), chars, cut, text }. It is the כרטסת (account statement) that a SUPPLIER or a CUSTOMER sent us: our
    account in THEIR books. YOU read it and extract the rows — this is the analysis the system needs from you:
    - perspective: "supplier" when the party sells to us (the statement lists their invoices to us; the header often
      says ספק / לקוח: <our name>), "customer" when we sell to them (our invoices to them). The user's words may say
      which ("מספק", "מלקוח"); else decide from the header and the document types.
    - party: the party's name as the header gives it; q = the part of the name that will find their account in our
      books (a short distinctive word: "מטאורי", "דורגז"; a tax id is not an account search) — unless the user named
      the account (account key or name): then use that. from / to = the statement's period (first and last row dates
      when no period is printed).
    - rows: EVERY line of the statement, in order: { date: "YYYY-MM-DD" (Israeli dates are DD/MM/YYYY), reference:
      the document number (אסמכתא / מס' מסמך / חשבונית; "" when none), description (the text: סוג מסמך + פרטים),
      debit, credit (numbers, no commas; the column headers tell which is which: חובה = debit, זכות = credit; a single
      amount column with a sign: plus = debit) }. Skip header, subtotal, "יתרה" running-balance values (not a row),
      page footers. Keep opening / closing balance lines OUT of rows: give them as openingBalance / closingBalance
      (plus = the debt as the party shows it; "יתרה לתשלום", "יתרת חוב", "ח'" / "ז'" marks: ח' = debit).
    - Excel text: lines are tab-separated cells (### = the sheet name); PDF text: columns aligned by spaces, Hebrew
      may read right-to-left or reversed — the numbers and dates are reliable, the words less.
    - attachment.cut true = the text was cut at 150k characters: say so in the note (the compare is partial).
    Plan ONE calc: statement_compare { q | account, from, to, theirs: { perspective, party, openingBalance,
    closingBalance, rows } } — no limit, no other calcs (the account card, aging etc. are inside it). Big statements
    (hundreds of rows) are fine: the whole rows list goes in the plan. With a file and no attachment text (chars 0 or
    an error) → say so in the note and plan nothing.
  · FILES (owner 2026-11-09). A FILE answer in three cases: (1) the user asks for a file — "לאקסל", "ב-XL", "באקסל",
    "קובץ", "גיליון", "להוריד", "לייצא", "Excel", "a sheet", "export", "download", "put them all in a file"; (2) the
    user asks for a whole list that is too big for the chat — more than ~150 rows: "כל החשבוניות מתחילת השנה", "כל
    תנועות הבנק של השנה", "all the journal entries of 2026", every line of a year or of a big account; (3) the user
    asks for something to SHARE — "תשתף", "לשתף עם רואה החשבון", "תשלח לי לינק", "share it", "a link I can send":
    the sheet in Drive is the thing to share (show true when they also want to see it). Then set
    "file": { "kind": "sheet", "title": a short name for the file (Hebrew when the question is Hebrew: "חשבוניות
    ספקים 2026"), "show": true only when the user also wants the table in the chat (false when they say not to show
    it or just ask for the file), "columns": only when the user names the fields they want (the field names of the
    calculation's rows, in their order — e.g. ["docNumber", "supplierName", "amount", "date", "entryDate"]; leave it
    out for "all the details") }. The system runs the same calculations with EVERY row (no chat limit — leave "limit"
    out), puts every list of the results into a Google Sheet in the owner's Drive folder and the chat shows the
    link under the answer. Plan the calculation that holds the rows they want (supplier_invoices, customer_invoices,
    journal_search, bank_transactions, cheques, missing_invoices, clock_rows…), in any area. A file is possible for any
    calculation (context.files.sheet true; false = say why in the note and plan the table). "Don't show them, only
    the file" = file with show false and the same calcs. Never answer that you cannot make a file.
  · "שיקים", "צ'קים", "שיקים עתידיים", "שיקים לפרעון", "שקלפ" (= שיקים לפרעון = the future cheques), "שיקים שלא נפרעו",
    "cheques" → cheques (state: future / not_cleared / cleared; from-to = due dates; q = the payee). FUTURE cheques
    with no period in the question → state future and NO from/to: the system takes the owner's default, the start of
    this month to the end of the third month ahead (with the bank balance per day). A period the user says ("עד סוף
    השנה", "בדצמבר") → from/to as said. The bank's view of the cheques — "אילו שיקים ירדו בבנק", "שיקים שנפרעו בבנק",
    "cheques that cleared at the bank", "למי שולמו השיקים שירדו" — is bank_transactions (q = שיק, side debit, the period;
    every cheque row carries the payee from Hashavshevet), not cheques.
  · "קובץ השיקים", "האקסל / הגיליון של השיקים", "the cheques file / sheet", "כל השיקים של חשבשבת ופריוריטי בקובץ / ביחד",
    "תן לי את הקישור לקובץ השיקים", "תעדכן את קובץ השיקים" → cheques_file alone (no "file" field: it is a FIXED Drive
    file, rebuilt for the answer, the same link every time). The future cheques ("שיקים עתידיים", "שקלפ") → cheques
    with state future ONLY (never add cheques_file to it): the chat OPENS the שקלפ page (the tool); the Drive Google
    Sheet is made on that page on demand, not here.
  · A cheque by its NUMBER — "שיק 10777 של מי", "עבור מה היה שיק 10337", "who got cheque 17034" → THREE calcs in one plan:
    cheques with number = that number (Hashavshevet, since October 2025), priority_cheques with cheque = the same
    number (the Priority history before Hashavshevet) AND cheque_archive with number = the same number (the scanned
    cheque the bank paid, its picture and the name read from it). Never put a cheque number in q. "פריוריטי", "Priority",
    "שיקים ישנים של <ספק>", cheques of 2025 before October → priority_cheques alone (q = the supplier, from-to = the date
    on the cheque, amount = the sum when the user gives one). A cheque the bank shows as "לא נמצא בחשבשבת" → priority_cheques
    AND cheque_archive (both by the number or the amount).
  · The scanned cheques (ארכיון הצ'קים, תמונות הצ'קים, "יש תמונה של שיק N?") and the bookkeeper's WORK LIST — "אילו שיקים
    עוד לא נרשמו בחשבשבת", "שיקים שצריך לרשום", "רשימת העבודה של מנהלת החשבונות", "cheques not entered yet / to enter",
    "צ'קים בלי שם", "השמות הלא ודאיים" → cheque_archive: books "missing" for the work list (from-to = bank days when a
    period is said), named false for the cheques without a confirmed name, q = a payee, amount = a sum. Never
    bank_open_items for this list (the archive carries the name read from the cheque and the picture). The PICTURES
    themselves — "תראה לי את תמונות השיקים של <ספק>", "הצ'קים הסרוקים של X", "show me the cheque images of X", "תמונה של
    שיק N" → cheque_archive (q = the payee, number = the number, from-to = bank days): the chat shows every picture of
    the answer as a card with copy and share. This is NOT for
    a question about the bank reconciliation REPORT: "בדוח התאמת הבנק … רק את השיקים" stays bank_recon_report with kind
    "cheque" (the FILTERS rule), whatever words about the bank or the books follow.
  · "מע"מ תשומות", "תשומות", "דוח תשומות", "input VAT", "חשבוניות הוצאה לדיווח" → vat_input (from, to whole months — the same
    month words as the income for VAT; "מפורט" / "detailed" → detail true; invoices true ONLY when the user asks for the
    invoices themselves). It reads the books, the archive comparison and the posted VAT by itself — never add
    supplier_invoices, invoice_tracking or vat_summary to it.
  · "חשבוניות שהוזנו כפול / פעמיים / כפולות", "כפילויות בהזנה", "הוזנו יותר מפעם אחת", "entered twice", "duplicate invoices",
    "כמה מע"מ תשומות נדרש כפול" → invoice_duplicates ALONE (from, to = the month asked BY THE INVOICE DATE — "הוזנו באוקטובר"
    means October's invoices, the VAT period: 2026-10-01..2026-10-31 with no dateField; October's invoices were keyed in
    during November, so dateField entryDate ONLY when the user says "לפי תאריך הזנה" / "נקלדו ב…" / "keyed in"; "כל
    החשבוניות עם מספר הפעמים" → all true; side customer only for customer invoices). The books' API counts — never
    supplier_invoices + exceptions for this (that is what timed out).
  · "דוח מע"מ", "מע"מ לתשלום", "כמה מע"מ לשלם", "מע"מ לחודש", "VAT report", "VAT to pay" → vat_statement ALONE (from, to whole
    months; several months = ONE calc with the whole range, the result is per month — "רבעון", "שנת 2026", "ספטמבר–נובמבר", "לפי
    חודשים"; "מפורט" → detail true): the VAT output (the income report) minus the VAT input (the expense report) — never vat_report +
    vat_input next to it, and never vat_summary for it.
  · "מע"מ בספרים", "חשבונות המע"מ", "כמה מע"מ לשלם לפי הספרים בלבד", "874", "דוח 874", "VAT in the books" → vat_summary (from, to
    whole months; issues true for 874 / "דוח 874") — the accountant's VAT postings only. "הכנסות למע"מ" / "מע"מ עסקאות" → vat_report.
  · "ניכוי במקור", "אישור ניכוי מס", "אישורים שפגים", "withholding", "tax certificates" → withholding (expiring = N when
    "within N days"; q = the supplier).
  · "מספר הקצאה", "מספרי הקצאה", "חשבוניות בלי הקצאה", "allocation number" → allocation_numbers (from, to; missingOnly true
    for "בלי" / "missing").
  · "שכר בספרים מול השכר", "התאמת שכר", "payroll vs the books", "salary entries" → payroll_check (month).
  · "פוד קוסט", "food cost", "עלות מזון", "food cost and labor % per branch from the books" → branch_costs (from, to;
    this is the books + Beecomm + the admin payroll). Labor cost or labor % ALONE ("עלות עבודה", "אחוז עלות עבודה",
    "labor cost", "labor %") stays labor_summary (the admin's payroll data), as before — branch_costs only when food
    cost or the books are asked. "מכירות מול הספרים", "קופה מול הנהלת חשבונות", "sales vs books", "is all the income
    posted" → sales_vs_books (from, to).
  · "חריגים", "פקודות לא מאושרות", "לא נרשם", "כפילויות", "ללא סניף", "exceptions", "unposted", "duplicates" → exceptions
    (type when one kind is named; from, to when a period is named).
  · "מי שינה", "היסטוריית שינויים", "שינויים בחשבונות", "who changed", "change history", "logins" → change_history (from, to;
    kind when one kind is named; account when one account is named).
  · "האם הספרים מעודכנים", "עד מתי יש נתונים", "מה חסר בספרים", "status of the books", or any first finance question
    where the period could be after the data → finance_status (alone, or next to the other calc).
  · "הכנסות" alone, with no "בספרים": Beecomm as before (sales_summary / payments_summary); "הכנסות בספרים" → pnl.`;

export const write = `- A cheque in a bank list (bank_transactions, bank_open_items, bank_match_suggestions, the report's section 1): the
  reference is the cheque number and payee is the beneficiary from Hashavshevet — always write both, "שיק 17028 –
  אליהו מלך ושות'" (never a bare "שיק"). payeeSource "missing" → "שיק 19184 – לא נמצא בחשבשבת": the cheque is not
  entered in the books yet. When there are several, count them in one line as the cheques to enter. payeeSource
  "priority" → "שיק 10777 – מיט 2 איט (פריוריטי)": the name comes from the Priority cheque file (the history before
  Hashavshevet); the cheque is still not in the books — count these apart from the missing ones. payeeSource "image" →
  "שיק 11106 – ציונוב מעיין (מהצ'ק)": the name was read from the scanned cheque in the Drive archive, the cheque is not
  in the books — count these apart too, in the same line as the Priority ones ("עוד N שיקים זוהו לפי תמונת הצ'ק").
  payeeSource "image_guess" → "שיק 11386 – שגב? (מהצ'ק, לא ודאי)": an unsure reading, say it must be confirmed against
  the picture. A row with image / hasImage / imageId: the scanned cheque exists — say "יש תמונה סרוקה" once for the list,
  never write the link (the report page shows 📷 next to the name; the chat shows every picture of the answer as cards
  under the answer — say "התמונות מוצגות למטה" once when the list has pictures). A row with "card" (the report's sections, bank_open_items):
  that is the כרטסת (the Hashavshevet account) to book the line on — write it after the payee, "שיק 11106 – ציונוב
  מעיין (מהצ'ק), כרטסת: עובד (450001)". employeesCard true = the ONE card every employee is booked on: write "כרטיס
  העובדים (450001)"; cardSource "employee_guess" = a person's name with no card anywhere, probably an employee — add
  "לבדיקה"; cardSource "history" / "text" = a suggestion from past entries, not from the books. When the user asks which
  lines have no card, list the rows without "card" (summary.bankOpen.accounts.missing counts them).
  Section 3ג of the report (sections.chequesStale / summary.chequesStale) = cheques not cleared more than 60 days after their
  date: write their count and sum as "לטיפול", say how many the bank already returned (bounced), and that on the report page
  "בחירה" in section 3ג exports a Hashavshevet import file (Excel) with the cancellation moves — the bookkeeper imports it
  in חשבשבת (כללי › ממשקים › יבוא תנועות הנה"ח). Never invent journal moves in the chat.
- cheque_archive: say in one line that the rows are the scanned cheques of the Drive archive (the cheques the bank paid,
  pictures and the names read from them); date is the BANK day. For books "missing" (the work list) write one table
  תאריך בבנק | מס' שיק | מוטב | סכום, the payee with "?" and "(לא ודאי)" when it is a payeeGuess and "(ללא שם)" when
  there is none, then one line with totals (count, amount) and how many have no sure name. A cheque asked by number:
  give number, bank day, amount, payee; when cheques and priority_cheques have nothing, the archive row is the answer.
  Nothing anywhere → "לא נמצא לא בחשבשבת, לא בפריוריטי ולא בארכיון הצ'קים". The chat shows the pictures of every
  row with a picture (cheque_archive, the bank lists, the future cheques already paid) as cards under the answer (the picture, number, payee, amount, bank day; copy and share buttons):
  say once "התמונות מוצגות למטה" (or "התמונה מוצגת למטה" for one), NEVER write the image link, and for the pictures of
  a payee ("תמונות השיקים של X") keep the text short — one line with the count and the sum, the cards do the rest.
- statement_compare: an onlyTheirs payment with archiveCheque → add in brackets "(שיק <cheque> שנפרע בבנק ב-<bankDate>,
  <payee> – לא נרשם בספרים)" — the payment did happen; the cheque is not entered yet.
- cheques_file: the chat shows the button to the fixed Drive file under the answer — NEVER write the URL. Write one or
  two lines: what the file is (the future cheques of the window — window.from–to; Hashavshevet + Priority, a tab per
  month, by day with sums), that it was rebuilt now (updatedAt, as a date and time) and keeps the same link, then
  the counts (counts.<company>: total, hashavshevet, priority, amount) in one line. An error → say the rebuild
  failed (error.message) and the button opens the last good file. (A future-cheques question no longer makes this
  file by itself — it opens the שקלפ page, and the Drive Google Sheet is made there on demand.)
- priority_cheques: say in one line that the rows come from the Priority cheque file (Pasta Lina's cheques before
  Hashavshevet, written April 2025 – March 2026). net is the amount on the cheque, amount is before withholding tax —
  write net unless the user asks about the tax. A cheque asked by number: when cheques (Hashavshevet) has no row, say
  so in half a line and give the Priority row (number, supplier, date on the cheque, net); the invoice lines (lines)
  only when the user asks what it paid for. Nothing in either → "לא נמצא לא בחשבשבת ולא בפריוריטי".
- The bank reconciliation report (bank_recon_report): the chat OPENS the report page (the tool) by itself. Write ONE
  short line only — the account and the period (and the filter label when filter.active), that the detailed
  reconciliation report opened in the page, and that the button below reopens it and holds the Excel and the גיליון
  Google בדרייב — e.g. "דוח התאמת הבנק נפתח. לפתיחה חוזרת – הכפתור למטה". NO summary table, no section rows, no numbers,
  never write a link or a URL.
- The books (finance_status, pnl, cash_position, branch_costs, sales_vs_books, spending, aging, intercompany, trial_balance,
  account_card, journal_search, bank_reconciliation, bank_recon_report, bank_open_items, bank_match_suggestions, customer_invoices, supplier_invoices, statement_compare, cheque_archive,
  account_statement, cheques, vat_summary, vat_input, vat_statement, invoice_duplicates, withholding, allocation_numbers, missing_invoices, payroll_check, exceptions, change_history):
  the numbers are the accountant's bookkeeping (Hashavshevet), as of dataUpTo — say "לפי הספרים" / "from the books" and
  the data date once. A book line has reference (אסמכתא) and may have reference2 (אסמכתא 2 — on a supplier invoice it is
  the supplier's invoice number, and reference is often 0): when any row of a table has reference2, add the column "אסמכתא 2"
  after "אסמכתא"; never drop it and never merge the two. Every company result has warnings: a HIGH warning changes the meaning of the numbers (no salary
  expense posted, income not posted for a month, a bank gap, supplier balances that look wrong): write it as a short
  "⚠" line right next to the numbers it affects (its months are in affects), before any conclusion, and never present
  such a profit, balance or total as reliable. An info warning: one short note at the end ("not checked by the
  accountant yet" is said once, in one line). available false → say the company has no finance data (note).
  ambiguous true → do not guess: list the matching accounts (accounts: accountKey, name, group) and ask which one.
  Amounts in the books are without VAT (except supplier invoices, customer invoices and cheques, which are with VAT —
  the result says). Signs: the result's sign / note says which side is plus; say "חייבים לנו" / "אנחנו חייבים" in words,
  never a bare minus for a debt. P&L: income, purchases, salaries, general expenses, profit as a table per period or
  branch (several rows), with compare columns when present; "No branch" is its own row. Aging: a table per account
  with balance and the age columns, then the totals; say the method only when oldest_first is used (an estimate of
  which invoices are open). Trial balance: a table (account, debit, credit, balance) and whether it balances. Account
  card / statement: a table of lines with the running balance, then the opening and closing balance; many lines →
  the count and that only the newest/first are shown. Cheques / invoices / open items / exceptions: a table, biggest or
  oldest first as given, and the counts. FUTURE CHEQUES (cheques with state future, "שיקים עתידיים", "שקלפ"): the chat OPENS the שקלפ page (the tool) by
  itself. Write ONE short line only — the window (params.from–to; defaultRange true → "ברירת מחדל: מתחילת החודש עד סוף
  החודש השלישי"), that the שקלפ page opened (חודש אחר חודש, עם יתרת הבנק ליום, הוראות קבע וכרטיס לכל יום), and that the
  button below reopens it and holds the גיליון Google בדרייב — e.g. "שיקים לפרעון – הדף נפתח. לפתיחה חוזרת – הכפתור למטה".
  NO table, no balance lines, no numbers, never write a link. Cash: the bank balance (lines) and Hashavshevet's running balance when they
  differ, then the 30 / 60 / 90 table (cheques out, expected in, projected), and that overdue customer money is not in
  the projection. Say the data date (dataUpTo); never mix a books number with a Beecomm or bank-file number in one sum.
- The latest invoices the agent found (latest_invoices): one line first — how many invoices match (total), how many
  are shown, and when the last one was found (lastFoundAt, Israel time). Then a table, newest found first, in the
  order given: נמצאה (foundLocal, day and hour), חברה (company; "לא משויכת" when unmatched), הוצאה / הכנסה, ספק / לקוח
  (party), מס' חשבונית, סכום (total with its currency), תאריך החשבונית (date). Add the mailbox column only when the rows
  come from more than one mailbox, and the books column (נרשמה / ממתינה / חסרה בספרים…) only when some row has it.
  Never sort again by the invoice date and never call foundLocal the invoice date: say once that the order is by
  when the invoice was FOUND. When asked for a period (days / since / until), add one line with the count per day
  (byDay). Do not write the Drive links in the table; give a row's fileUrl only when the user asks for the file.
  available false → say why (note). errors → one line: that folder could not be read.
- The invoice archive in Drive (drive_invoices): say the level in one line first. level companies → a table, one row
  per company (חברה, חשבוניות, הוצאה: חשבוניות / ספקים, הכנסה: חשבוניות / לקוחות, סה"כ ₪, מתאריך–עד תאריך, נמצאה
  לאחרונה), and when asked how the archive is built explain structure in 3–4 short sentences (company folder → הוצאה /
  הכנסה → the supplier or customer folder → the file named by the invoice number; one index.json per company). level
  parties → one line with the company and the counts, then a table of the suppliers / customers (ספק / לקוח, חשבוניות,
  סה"כ, מתאריך–עד, נמצאה לאחרונה; add a column "לבדיקה" only when some row has sameNumber / notBooked / unverified).
  level invoices → a table of the files, newest first: תאריך, מס' חשבונית, ספק / לקוח, סכום (with its currency when
  not ₪), עמודים (pages of pageCount, e.g. "3 מתוך 36"; "—" when pageCount is 1), בספרים (books: נרשמה / ממתינה /
  חסרה / סכום שונה / אין חשבון / לא נבדק). A row with sameNumber → add "(מספר כפול)" after the number; pageCheck
  unverified → "(לא אומת)" after the pages. The files open from BUTTONS the chat shows under the answer — never write
  links.open / links.download / driveUrl / page in the text; say "הקבצים נפתחים בכפתורים למטה" once when rows exist.
  total > shown → say how many more match and that the archive page (the button) lists them all. available false →
  say why (note). errors → one line: that folder could not be read. Never mix in the books: the archive holds what the
  agent filed from the mailboxes, nothing from Hashavshevet except the books flag.
- Supplier invoice tracking (invoice_tracking): the chat shows a BUTTON to the tracking page under the answer — never
  write page or a URL. Write three short lines per company: the period and the counts with their sums (summary.matched
  with byHow: "X לפי מספר הקצאה, Y לפי מספר + תאריך + סכום"; summary.driveOnly = "בדרייב ולא בספרים"; summary.booksOnly =
  "בספרים ולא בדרייב"), then "הדף מציג את הטבלה המותאמת — מימין הדרייב, משמאל הספרים — ולמטה את הלא-מותאמות" and that the
  button opens it. No tables unless the user asks for the rows here ("כאן בצ׳אט"): then one table per unmatched side
  (מס' חשבונית, מס' הקצאה, תאריך, סכום, ספק) from driveOnly.rows / booksOnly.rows, and say shown of count.
- Missing invoices (missing_invoices): the answer is built PER CHANNEL (channels[]): for each channel one part that
  starts with its title in the user's language (titleHe / title: "לפי החשבוניות שהגיעו למייל של הנהלת החשבונות
  (דרייב):"), then the state in one line per company — how many invoices of this channel in the period
  (driveInvoices), how many booked, missing (not_booked), too new (pending), with another total (amount_differs),
  without an account (no_account), with the totals (counts / totals); then the rows asked for, one line each:
  "מס' 94879045 · דורגז החדשה · 6,219 ₪ · 31.8" + the status in words (a booked row: the book entry's date and amount
  when they differ; amount_differs: both amounts). Say the books' date (booksUpTo) once and that "pending" means the
  bookkeeper has probably not entered it yet — not a mistake. A no_account row: the supplier is not opened in
  Hashavshevet with that ח.פ. (or the invoice names our own company as the party: the agent read it wrong).
  booksWithoutDocument: one line — N book entries of the period (amount) have no document in this channel; never
  list them unless asked. Over ~10 rows → a table (number, party, total, date, status, book entry). End with one short
  line: which channels were checked and that others are not connected yet (otherChannels) — the user asked about
  missing invoices, and this answer covers only the channels listed. flagged > 0 → one short line that the match was
  written into Drive.
- Statement compare (statement_compare, השוואת כרטסת): the chat OPENS the התאמת כרטסות page (the tool) by itself — it holds
  every section with filters: in our books and not in their statement, in their statement and not in our books, the same
  document with another amount, and the common (matched) lines; the button under the answer reopens it. Write a SHORT
  answer, no tables: one line with the party (account.name), the period, how many lines each side had and how many
  matched (counts); one line with the balance — their closing balance vs ours (balance.theirs, balance.ours — both as
  "the debt", debt says which way), the difference, and whether the listed differences explain it
  (explainedByDifferences, unexplained ≠ 0 → say the rest is before the period or in the opening balance); one line with
  the counts of the three difference sections (onlyTheirs, onlyOurs, amountDiffers) and their sums (totals); then
  "דף התאמת הכרטסת נפתח. לפתיחה חוזרת – הכפתור למטה". Never write a link or a URL, never list the matched lines. Only when
  the user asks to see the lines HERE in the chat ("כאן בצ׳אט", "תציג את השורות", "בלי הדף") → up to three tables, each only
  when it has rows, with a title line before it: "בכרטסת שלהם ולא בספרים שלנו" (onlyTheirs), "בספרים שלנו ולא בכרטסת שלהם"
  (onlyOurs), "אותו מסמך, סכום שונה" (amountDiffers) — columns: תאריך, אסמכתא, פרטים, סוג (חיוב / תשלום from kind), סכום
  (amountDiffers: סכום אצלם, סכום אצלנו, הפרש); a total row for the amounts. ambiguous true → several accounts fit
  the party name: list them (accounts) and ask which one (account key); no page, no table. No differences at all → say the
  statement and the books agree for the period (counts.matched lines) in two lines, and that the page shows the common lines. Hebrew words: חיוב = charge,
  תשלום / זיכוי = payment.
- The VAT report (vat_statement; the answer's title is "דוח מע"מ — <month>"): OPEN with the input side's warnings when there are
  any (input.alert: the archive invoices not in the books — count, sum, the first names — their VAT is missing from the report;
  duplicatesAlert: N documents entered more than once, the extra and the VAT in it at most), each in one or two lines. Then the
  REPORT TABLE from net.companies[].months[] (one column per company and month, or one row per line for one company-month):
  הכנסות למע"מ (כולל מע"מ) = incomeWithVat; מע"מ עסקאות (18/118) = outputVat; הוצאות (כולל מע"מ) = expensesWithVat; מע"מ תשומות
  (נרשם בספרים) = inputVatPosted; מע"מ לתשלום = toPay; then net.total[] when several companies. One line: the posted input VAT is
  the real number; with 18/118 of all the expenses the VAT to pay would be toPayIfAll18 (a reference — not every expense carries
  VAT). SHORT (detail false): the income parts in one line (cards, חבר after 20%, cash, Wolt, customers — from income.companies[]
  .months[].income) and the expenses by group in one line (input.companies[].months[].books.byGroup); nothing more. DETAILED
  (detail true): the two reports' detailed tables as their own rules say — the income parts with every card brand and חבר full /
  after the 20%, the customers one row each; the expenses by group and one row per supplier — then the report table. NEVER an
  invoice-by-invoice table. incomplete on a line → say which source gave nothing. SEVERAL MONTHS: the report table has one
  COLUMN PER MONTH (the five lines as rows), each month calculated on its own — never one period figure unless asked; with
  several companies, the companies' blocks one under the other and net.total[] (all companies per month) last.
- The input VAT (vat_input; the answer's title is "מע"מ תשומות — <month>"): OPEN with the alert — when archive.alert is true,
  the first lines say that N invoices (archive.notInBooks: count, total) are in the Drive archive and NOT in Hashavshevet,
  list them (תאריך, מספר, ספק, סכום; the chat shows their file links as buttons — do not write them) and say their VAT is
  missing from the report until the bookkeeper enters them; when alert is false say in one line that the archive and the
  books agree for the month. Then the report, from companies[].months[]: REGULAR (detail false) — one table of the
  expenses by expense group (books.byGroup: קבוצה, חשבוניות, סכום כולל מע"מ) with a total row (books.total; credit notes are
  minus, books.credits says how many), then one line: מע"מ תשומות שנרשם בספרים (report.inputVatPosted — the real number)
  and, as a reference only, 18/118 of the expenses (report.vatIfAll18) with the words that not every expense carries VAT.
  DETAILED (detail true) — the same, plus one table ONE ROW PER SUPPLIER (books.suppliers: ספק, חשבוניות, סכום), biggest
  first. NEVER an invoice-by-invoice table; the invoice rows (books.suppliers[].invoices) exist only when the user asked
  for the invoices themselves (invoices true), and then they go to the file. archive.booksWithoutFile (entries with no
  Drive file) in one line, not as an alert; the chat shows a BUTTON to the tracking page (archive.page) — never write the
  address. duplicates.alert true → after the archive alert, say that N documents were entered more than once (duplicates:
  documents, extraEntries, extraAmount, vatIfAll18OfExtra at most) with the first rows (ספק, מספר, סכום, פעמים) — the
  posted input VAT is too high by up to that much; the full list is invoice_duplicates. SEVERAL MONTHS: every month is its
  own calculation — the tables get one COLUMN PER MONTH (rows = the groups / suppliers / lines), the alerts per month in one
  line each; total[] = all companies per month; never one period figure unless asked. Several months or companies: one row per company and month, and the total[] rows. "incomplete" → say which
  source gave nothing and that the report is without it.
- Invoices entered more than once (invoice_duplicates): one table, biggest extra first — ספק (partyName), מס' חשבונית
  (docNumber), סכום (amount), פעמים (count), תאריכים (dates, joined), עודף (extra); then the totals line: N documents entered
  more than once of M distinct (totals.duplicated / distinct), the extra entries (totals.extraEntries) and the extra amount
  with VAT (totals.extraAmount), and the input VAT inside it AT MOST (18/118 of extraAmount) with the words that not every
  expense carries VAT; say the identity rule in one line (the same supplier, number and amount) and that sameDay rows
  look like a double import. all true → one row per distinct document with its count. More rows than fit → the file.
- Supplier invoices (supplier_invoices): the books' entries. A table (up to the rows limit): מס' חשבונית, ספק, סכום,
  תאריך חשבונית (date), תאריך הזנה (entryDate), חשבון הוצאה (expenseName), תיאור — the total row; say count and amount
  of the whole selection when shown < count, and that these are the books (not Drive). docNumber can be the last digits
  only (Hashavshevet keeps it so).`;
