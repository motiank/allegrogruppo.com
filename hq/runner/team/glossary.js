// The owner's words (owner 2026-12-31: the same term was relearned one correction at a time — שקלפ, גיליון התלושים, חבר vs מולטיפס,
// "הוזנו", "לטיפול" ≠ "רעש", "דוח מע"מ" = the full statement). One list, read by the CEO (it writes the tasks in the members' words)
// and the Writer (it names things in the owner's words). Pure text; add a line when a term is corrected again.
export const GLOSSARY = [
  'שקלפ / שק"לפ = שיקים לפרעון: the cheques we wrote that have not been paid yet, by due day (from the start of this month to the end of the third month ahead, with the bank balance per day). Not the cheques we received.',
  'גיליון התלושים = the payslip Excel of a branch and month (never "קובץ התלושים"); קובץ מיכפל / שקלולית = the payroll software import file. Both are built the admin\'s way and put in Drive.',
  'חבר = the members-club payment type in Beecomm (the "PRIVATE LABEL BRAND" brands), counted at 80% for VAT; מולטיפס, הקפה, סודקסו, תן ביס, וולט are OTHER payment types, never "חבר" and never "credit card". Mishloha is its own group.',
  'כרטיס אשראי / אשראי = VISA, MASTERCARD, AMEX, DINERS, ISRACARD, DISCOVER, MAESTRO only.',
  '"דוח מע"מ" (alone) = the FULL VAT statement: income for VAT (output VAT) minus input VAT = VAT to pay (vat_statement). "הכנסות למע"מ" / "מע"מ עסקאות" = the income side only (vat_report). "מע"מ תשומות" / "תשומות" = the input side only (vat_input). "מקוצר" = the short form, "מפורט" = every brand / supplier.',
  '"הוזנו" / "נקלטו" (invoices) = keyed into the books: the ENTRY date (dateField entryDate), not the invoice date. "חשבוניות של אוקטובר" = the invoice date.',
  'לטיפול (in the bank reconciliation) = a stale cheque, over 60 days and not cleared: work to do, NEVER hidden. רעש = two opposite moves that cancel each other (an entry and its reversal): hidden by default, never "לטיפול".',
  'כרטסת = the account card of a supplier / customer / account in Hashavshevet (account_card); "התאמת כרטסת" = comparing THEIR statement (the attached file) with our card (statement_compare).',
  'אסמכתא 1 = the reference of a journal entry (a cheque number on a cheque line); אסמכתא 2 = the second reference (the supplier\'s invoice number on a supplier invoice, where אסמכתא 1 is often 0).',
  'דפי בנק / תנועות בנק = the lines of the uploaded bank file (bank_transactions); "בספרים" / "בחשבשבת" = the books. "סעיף 1" = bank lines missing from the books, "סעיף 2" = book lines missing from the bank, "3ג" = stale cheques.',
  'שבוע = Sunday to Saturday, always. "השבוע" = Sunday to today; "שבוע שעבר" = the previous Sunday–Saturday.',
  'סניף = a restaurant (branch); חברה = a company with several restaurants and its own books. A closed restaurant (הרצליה, closed 2025-06-21) still belongs to its company\'s reports for the months it was open.',
  'הקפה = sales on account (charged later), not cash. טיפים / שירות = tips, never income.',
];

export const glossaryBlock = () => ['<glossary>', ...GLOSSARY.map((l) => `- ${l}`), '</glossary>'].join('\n');
