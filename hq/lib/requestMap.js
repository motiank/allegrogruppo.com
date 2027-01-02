// The request map (owner 2026-12-05: "take the history of all the chats and tasks so far and compress it; map user request types
// to the action needed to accomplish the task; as super admin I want to be able to request this list"). Pure: no DB, no model.
// Built from the 326 stored questions (Oct 26 – Dec 5, 2026) and the 188 labelled eval questions, grouped by what the system ran;
// 57 types since the legal writer (2026-12-05).
// The server (src/services/ai.js ask) answers "מפת הבקשות" at once with requestMapAnswer — the super admin only (anyone else gets the
// team map). `count` = how many times the type was asked up to 2026-12-05 (0 = only in the eval set so far). Keep this file in step
// with the calcs (src/services/ai.js CALCS), the prompt parts (runner/team/parts) and the pages — it is the one place that says, in
// the owner's words, what a request makes the system do.

export const REQUEST_TYPES = [
  // ---- sales and performance (the analyst)
  { id: 'sales-period', group: 'sales', he: 'מכירות לתקופה / לסניף', ex: 'מה המחזורים של כל מסעדה באוקטובר', member: 'analyst', how: 'sales_summary (ביקום) לתקופה ולסניפים, כולל השוואה לתקופה הקודמת', out: 'טבלה: הכנסות, חשבונות, סועדים, ממוצע לחשבון, שינוי', count: 15 },
  { id: 'sales-daily', group: 'sales', he: 'מכירות / סועדים לפי יום', ex: 'ההכנסות של רעננה ברמה יומית החודש', member: 'analyst', how: 'sales_daily (ביקום) יום-יום; ימים חסרים מסומנים', out: 'טבלה לפי יום + סה"כ', count: 6 },
  { id: 'daily-dashboard', group: 'sales', he: 'דשבורד יומי', ex: 'דשבורד יומי', member: 'analyst', how: 'daily_dashboard — היום בזמן אמת או היום הסגור האחרון, לפי מסעדה', out: 'הכנסות, סועדים, הכנסה לסועד, זיכויים לכל מסעדה', count: 7 },
  { id: 'weekly-perf', group: 'sales', he: 'דוח ביצועים שבועי מול אשתקד', ex: 'ממוצע ההכנסה היומי החודש מול אותו חודש בשנה שעברה', member: 'analyst', how: 'month_vs_last_year', out: 'טבלה לפי מסעדה: ממוצע יומי החודש / אשתקד / שינוי %', count: 2 },
  { id: 'waiters', group: 'sales', he: 'ביצועי מלצרים', ex: 'ביצועי מלצרים החודש', member: 'analyst', how: 'waiter_performance לתקופה', out: 'טבלה לכל מסעדה: מלצר, הזמנות, הכנסות, טיפים', count: 2 },
  { id: 'busiest', group: 'sales', he: 'המשמרות העמוסות', ex: 'אילו משמרות היו הכי עמוסות בשבוע שעבר', member: 'analyst', how: 'sales_by_shift + staffing_actual', out: 'משמרות לפי הכנסות וסועדים, עם כוח האדם שהיה', count: 1 },
  { id: 'why-change', group: 'sales', he: 'למה ההכנסות השתנו', ex: 'למה ההכנסות ירדו בחודש שעבר לעומת החודש שלפניו', member: 'analyst', how: 'sales_summary פעם אחת על התקופה המאוחרת (הוא כבר משווה ומפרק לכמות ולממוצע)', out: 'הסבר: אפקט כמות מול אפקט ממוצע לחשבון', count: 1 },
  { id: 'kpi', group: 'sales', he: 'ניתוח מדדים (עלות שכר %, food cost, prime cost)', ex: 'מה עלות השכר באחוזים מהמכירות בנובמבר לפי סניף', member: 'analyst', how: 'labor_summary / branch_costs / pnl — אותה תקופה לשני צדי היחס; הערכה של רו"ח כשיש שאלת שיקול דעת', out: 'שורת ממצא, טבלת מדדים, מקורות עם תאריכים', count: 2 },
  // ---- the register, the cards, VAT
  { id: 'card-week', group: 'cards', he: 'צפי הכנסות מכרטיסי אשראי השבוע', ex: 'מה צפי ההכנסות השבוע מכרטיסי אשראי', member: 'analyst', how: 'card_income_week (ביקום: עסקאות השבוע שעבר שנכנסות השבוע, לפי חברה)', out: 'סכום צפוי לפי חברת אשראי ויום', count: 27 },
  { id: 'pay-methods', group: 'cards', he: 'הכנסות לפי אמצעי תשלום / סוג כרטיס', ex: 'ההכנסות לפי סוג כרטיס בביקום בשבוע שמתחיל ב-11.10', member: 'analyst', how: 'payments_summary לתקופה (group שבוע/חודש)', out: 'טבלה לפי אמצעי תשלום / מותג, סה"כ', count: 28 },
  { id: 'cards-vs-bank', group: 'cards', he: 'אשראי בקופה מול הבנק', ex: 'האם כל כסף האשראי של השבוע שעבר הגיע לבנק', member: 'analyst', how: 'cards_vs_bank — ביקום מול הזיכויים של חברות האשראי בקובץ הבנק', out: 'טבלה לפי שבוע/חברה: קופה, בנק, הפרש', count: 2 },
  { id: 'vat-report', group: 'cards', he: 'הכנסות למע"מ לחודש (מע"מ עסקאות)', ex: 'הכנסות למע"מ לחודש נובמבר', member: 'bookkeeper', how: 'vat_report: ביקום — כרטיסי אשראי, 80% מ-חבר, מזומן; ארכיון החשבוניות — חשבוניות וולט; חשבשבת — חשבוניות הלקוחות, שורה ללקוח (הכול כולל מע"מ); "מפורט" = גם כל מותג אשראי וחבר במלואו ואחרי 20%; החשבוניות עצמן רק כשמבקשים אותן (לקובץ); "לפי הספרים" → vat_summary', out: 'טבלת מקורות ההכנסה, טבלת לקוחות (שורה ללקוח), סה"כ והמע"מ שבתוכו', count: 5 },
  // ---- the bank
  { id: 'bank-lines', group: 'bank', tool: '/bank/lines', he: 'תנועות / דפי בנק', ex: 'דפי הבנק של חודש יוני', member: 'bookkeeper', how: 'תשובה מיידית עם שני קישורים: עמוד תנועות הבנק או כאן בצ׳אט (bank_transactions)', out: 'העמוד עם הסינון, או טבלת תנועות בצ׳אט', count: 27 },
  { id: 'bank-summary', group: 'bank', he: 'כמה נכנס ויצא בבנק', ex: 'כמה כסף נכנס ויצא החודש', member: 'bookkeeper', how: 'bank_summary לתקופה (מקובץ הבנק), לפי חודש / מקור', out: 'כניסות, יציאות, יתרה', count: 9 },
  { id: 'bank-party', group: 'bank', he: 'כסף שעבר מגוף מסוים / בין החברות', ex: 'כמה כסף הועבר מאנקור לפסטה לינה בשנה האחרונה', member: 'bookkeeper', how: 'bank_transactions עם סינון שם / חשבון נגדי; בין החברות גם intercompany מהספרים', out: 'רשימת ההעברות וסה"כ', count: 6 },
  // ---- the books
  { id: 'bank-recon', group: 'books', tool: '/accounting/bank-recon', he: 'דוח התאמת בנק מפורט', ex: 'דוח התאמת בנקים לשנת 2026', member: 'bookkeeper', how: 'bank_recon_report (Finance API): סעיפים, סינונים, רעשים, כרטסת לכל שורה; הצ׳אט נותן קישור לעמוד + אקסל', out: 'הקישור לדוח, סיכום הסעיפים, רשימת לטיפול', count: 40 },
  { id: 'bank-missing', group: 'books', tool: '/accounting/bank-missing', he: 'תנועות בנק שחסרות בספרים – מועמדים להתאמה וייצוא לחשבשבת', ex: 'אילו תנועות בנק עדיין לא נרשמו בספרים?', member: 'bookkeeper', how: 'bank_recon_report סעיף 1 (bank_open_items); הכלי מציג לכל תנועת בנק את המועמדים בספרים (כרטסת, אסמכתא, סכום ±5%, תאריך ±14 יום) ומייצא את המסומנות כתנועות יומן לייבוא', out: 'ספירה וסכום + הקישור לכלי', count: 0 },
  { id: 'ledger-card', group: 'books', he: 'כרטסת של ספק / לקוח / חשבון', ex: 'כרטסת של אמן הדגים', member: 'bookkeeper', how: 'account_card (חשבשבת) לפי שם או מספר חשבון, לתקופה', out: 'תנועות הכרטסת עם אסמכתא 1/2 ויתרה', count: 20 },
  { id: 'party-status', group: 'books', he: 'מצב ספק: חשבוניות פתוחות ותשלומים', ex: 'מה המצב עם הספק גמלא הראל', member: 'bookkeeper', how: 'account_statement', out: 'חשבוניות, תשלומים, יתרה', count: 3 },
  { id: 'statement-compare', group: 'books', tool: '/accounting/statement-recon', he: 'התאמת כרטסת ספק / לקוח (קובץ מצורף)', ex: 'מצורפת כרטסת של אוטו דגים, בצע התאמה', member: 'bookkeeper', how: 'הקובץ (PDF/Excel/CSV) → טקסט → statement_compare מול הכרטסת שלנו; עמוד התאמת כרטסות', out: 'מה חסר אצלנו, מה חסר אצלם, הפרשי סכום, פער יתרה + קישור לעמוד', count: 10 },
  { id: 'vat-statement', group: 'cards', he: 'דוח מע"מ לחודש (עסקאות פחות תשומות)', ex: 'דוח מע"מ לחודש נובמבר', member: 'bookkeeper', how: 'vat_statement: הכנסות למע"מ והמע"מ שבהן (18/118) פחות מע"מ התשומות שנרשם בספרים = מע"מ לתשלום; מצרף את שני הדוחות ואת ההתראות שלהם; "מפורט" = שניהם מפורטים', out: 'טבלת שורות המע"מ: הכנסות, מע"מ עסקאות, הוצאות, מע"מ תשומות, לתשלום; ההתראות', count: 0 },
  { id: 'vat-input', group: 'books', he: 'מע"מ תשומות לחודש (דרייב מול הספרים)', ex: 'מע"מ תשומות לחודש נובמבר', member: 'bookkeeper', how: 'vat_input: חשבוניות הספקים מחשבשבת לפי קבוצת הוצאה ("מפורט" = גם לפי ספק), מע"מ התשומות שנרשם בספרים, והשוואה לארכיון החשבוניות — חשבונית שבארכיון ולא בספרים = התראה בראש התשובה; החשבוניות עצמן רק כשמבקשים אותן (לקובץ)', out: 'התראה על חשבוניות שלא נקלטו, טבלת הוצאות (כולל מע"מ), מע"מ תשומות שנרשם', count: 0 },
  { id: 'invoice-duplicates', group: 'books', he: 'חשבוניות שהוזנו כפול', ex: 'אילו חשבוניות הוזנו פעמיים באוקטובר וכמה מע"מ תשומות זה מוריד', member: 'bookkeeper', how: 'invoice_duplicates (Finance API /invoices/duplicates): אותו ספק + אותו מספר + אותו סכום, כמה פעמים הוזן, העודף; "הוזנו ב…" = לפי תאריך ההזנה; all = כל המסמכים עם מספר הפעמים', out: 'טבלה: ספק, מספר, סכום, פעמים, תאריכים, עודף; סה"כ העודף והמע"מ שבו לכל היותר', count: 1 },
  { id: 'supplier-invoices', group: 'books', he: 'חשבוניות ספק בספרים', ex: 'כל החשבוניות של דרים קפה מאז 1.10', member: 'bookkeeper', how: 'supplier_invoices (תאריך, תאריך הזנה, מספר, סכום); רשימה גדולה → גיליון בדרייב', out: 'טבלה / קובץ', count: 8 },
  { id: 'customer-invoices', group: 'books', he: 'חשבוניות לקוח / הכנסות בספרים', ex: 'ההכנסות בספרים של רעננה', member: 'bookkeeper', how: 'customer_invoices / pnl לפי סניף', out: 'טבלה', count: 6 },
  { id: 'missing-invoices', group: 'books', he: 'חשבוניות בדרייב שלא נקלטו בספרים', ex: 'עבור על כל החשבוניות בדרייב וודא שהוזנו לספרים', member: 'bookkeeper', how: 'missing_invoices (אינדקס סוכן החשבוניות מול חשבשבת: ח.פ., סכום, תאריך, מספר)', out: 'רשימה לפי ספק: ספק, מספר, תאריך, סכום', count: 15 },
  { id: 'invoice-tracking', group: 'books', tool: '/invoices/tracking', he: 'מעקב חשבוניות ספקים (דרייב מול ספרים)', ex: 'פתח את דף מעקב החשבוניות', member: 'bookkeeper', how: 'invoice_tracking → העמוד: התאמה לפי מספר הקצאה / מספר + תאריך + סכום', out: 'ספירות + כפתור לעמוד', count: 1 },
  { id: 'drive-archive', group: 'books', tool: '/invoices', he: 'ארכיון החשבוניות בדרייב / פתח חשבונית', ex: 'תראה לי את החשבוניות של אוטו דגים בארכיון', member: 'bookkeeper', how: 'drive_invoices (חברה → ספק → קבצים); קובץ נפתח דרך השרת', out: 'רשימת הקבצים, קישורים', count: 1 },
  { id: 'latest-invoices', group: 'books', he: 'החשבוניות האחרונות שהסוכן מצא', ex: 'מה 50 החשבוניות האחרונות של פרימיום איטליה', member: 'bookkeeper', how: 'latest_invoices (לפי זמן המציאה)', out: 'טבלה', count: 0 },
  { id: 'books-fresh', group: 'books', tool: '/system', he: 'עד מתי הספרים / הבנק מעודכנים', ex: 'מה מצב הספרים של פסטה לינה, עד מתי הם מעודכנים', member: 'bookkeeper', how: 'finance_status (+ bank_summary לקובץ הבנק); עמוד סטטוס מערכת', out: 'תאריך הסנכרון, שלמות כל חודש', count: 6 },
  { id: 'pnl', group: 'books', he: 'רווח והפסד', ex: 'רווח והפסד של החודש שעבר לעומת אותו חודש אשתקד', member: 'bookkeeper', how: 'pnl (לפי חודש / סניף / חשבון, compare)', out: 'טבלת רו"ה', count: 1 },
  { id: 'aging', group: 'books', he: 'יתרות ספקים / לקוחות לפי גיל חוב', ex: 'דוח יתרות ספקים', member: 'bookkeeper', how: 'aging (side ספקים/לקוחות)', out: 'טבלה לפי גיל', count: 1 },
  { id: 'journal', group: 'books', he: 'פקודות יומן / סוגי תנועה', ex: 'פקודות יומן של מנה 258', member: 'bookkeeper', how: 'journal_search', out: 'טבלת פקודות', count: 3 },
  { id: 'cash', group: 'books', he: 'תזרים / מצב מזומנים', ex: 'תזרים מזומנים לשלושת החודשים הקרובים', member: 'cpa', how: 'cash_position (יתרה, שיקים לפרעון, חשבוניות לקוח פתוחות); הערכת רו"ח כשמבקשים "איך לבנות"', out: 'יתרה היום וב-30/60/90 יום + הערכה', count: 2 },
  { id: 'cpa-advice', group: 'books', he: 'שאלת שיקול דעת: מס / מבנה / דיבידנד', ex: 'האם כדאי לנו למשוך דיבידנד או שכר מהחברה', member: 'cpa', how: 'הנתונים הרלוונטיים (ספרים) + הערכת רו"ח (Opus) מקובץ הידע, עם משפט סיום קבוע', out: 'תשובה קצרה, הכלל והסעיף, המשמעות לנו, מה לבדוק', count: 1 },
  // ---- cheques
  { id: 'shaklap', group: 'cheques', tool: '/cheques', he: 'שקלפ — שיקים לפרעון לפי יום', ex: 'שקלפ', member: 'bookkeeper', how: 'תשובה מיידית עם קישור לעמוד שיקים לפרעון או כאן בצ׳אט (cheques + priority_cheques, יתרת בנק לכל יום; קובץ קבוע בדרייב)', out: 'העמוד / טבלה לפי יום עם היתרה הצפויה', count: 23 },
  { id: 'cheque-lookup', group: 'cheques', he: 'שיק לפי מספר / השיקים של מוטב / תמונות', ex: 'שיק מספר 16800 — ספר לי עליו', member: 'bookkeeper', how: 'cheques + priority_cheques + cheque_archive (חשבשבת, פריוריטי, הסריקות בדרייב)', out: 'פרטי השיק; תמונות ככרטיסים עם העתקה ושיתוף', count: 18 },
  { id: 'cheque-worklist', group: 'cheques', he: 'שיקים שירדו בבנק ולא נרשמו בחשבשבת', ex: 'תן לי את רשימת העבודה של מנהלת החשבונות', member: 'bookkeeper', how: 'cheque_archive (books=missing)', out: 'שם, סכום, יום הבנק, תמונה, החשבון המתאים', count: 1 },
  { id: 'cheques-file', group: 'cheques', he: 'קובץ השיקים המלא בדרייב', ex: 'תן לי את הקישור לקובץ השיקים המלא', member: 'bookkeeper', how: 'cheques_file — הגיליון הקבוע נכתב מחדש ונותן את הקישור', out: 'קישור קבוע', count: 1 },
  // ---- payments
  { id: 'pay-plan', group: 'payments', tool: '/payments', he: 'תשלום מתוכנן / הוראת תשלום חוזרת', ex: 'תשלם לאימפורט 20 אלף ב-5 תשלומים בשבוע השלישי בכל חודש', member: 'bookkeeper', how: 'הצעת שינוי (payments ops) שמחכה לאישור בצ׳אט; נסמן "שולם" רק מקובץ הבנק', out: 'הצעה לאישור, לוח התשלומים', count: 4 },
  { id: 'pay-due', group: 'payments', tool: '/payments', he: 'מה לשלם היום / השבוע', ex: 'מה צריך לשלם השבוע', member: 'bookkeeper', how: 'payments_due', out: 'רשימת התשלומים המתוכננים', count: 0 },
  // ---- manpower
  { id: 'employees', group: 'manpower', he: 'עובדים: רשימה, שכר, חדשים, חסר 101, לפי מחלקה', ex: 'רשימת העובדים הפעילים ברעננה עם השכר', member: 'payroll', how: 'employees (סינון סניף/תפקיד/תקופה/מחלקה מטבח-אולם לפי שעון טאביט; מספר מיכפל לכל עובד; שעות לפי תעריף → גם payroll_files, בעמודות של הדוח הסופי של טאביט + הפסקות, עם בדיקת התאמה)', out: 'טבלה', count: 31 },
  { id: 'staff-changes', group: 'manpower', he: 'מי עזב ומי חדש', ex: 'מי עזב ומי חדש ברעננה בנובמבר', member: 'payroll', how: 'staff_changes (טאביט חודש מול חודש)', out: 'שם ומספר מיכפל בלבד', count: 5 },
  { id: 'labor-cost', group: 'manpower', he: 'עלות שכר / השלמות / שעות לפי סניף', ex: 'עלויות כוח אדם בחודש ספטמבר', member: 'payroll', how: 'labor_summary (שעות, עלות מעסיק, % מהמכירות)', out: 'טבלה לפי סניף / שבוע', count: 7 },
  { id: 'shifts', group: 'manpower', he: 'המשמרות של עובד / מי היה במשמרת', ex: 'כל המשמרות של <שם העובד> באוקטובר', member: 'payroll', how: 'clock_rows / staffing_actual (שעון טאביט)', out: 'טבלת שעון', count: 4 },
  { id: 'attendance', group: 'manpower', he: 'בעיות נוכחות / בעיות בהכנת השכר', ex: 'הצג בעיות נוכחות — חסר לעובד כניסה או יציאה', member: 'payroll', how: 'attendance_report / payroll_issues', out: 'רשימת הבעיות', count: 3 },
  { id: 'planned-actual', group: 'manpower', he: 'מתוכנן מול בפועל / משמרות פתוחות', ex: 'הצג לי משמרות פתוחות מהחודש', member: 'payroll', how: 'planned_vs_actual_hours', out: 'טבלה לפי שבוע', count: 2 },
  { id: 'forecast', group: 'manpower', he: 'כמה עובדים צריך במשמרת (תחזית)', ex: 'כמה טבחים צריך בתל אביב ביום שישי בבוקר', member: 'payroll', how: 'staffing_forecast_week / staffing_forecast (עמוד סידור); שינוי בסידור = הצעה לאישור', out: 'תחזית לפי יום ומשמרת', count: 0 },
  { id: 'payslips', group: 'manpower', he: 'גיליון התלושים / קובץ המיכפל לחודש', ex: 'גיליון התלושים של נובמבר לרמת החיל', member: 'payroll', how: 'התהליך המלא של האדמין בלי שמירה: עדכון מטאביט → בניית השכר → שני הקבצים לדרייב (מוחלפים במקום); בעיות המשמרות מדווחות ולא עוצרות', out: 'קישורי הדרייב, סה"כ, טבלת בעיות משמרות, מי לא ניתן לייצוא', count: 10 },
  { id: 'emp-number', group: 'manpower', he: 'מספר עובד במיכפל / שקלולית', ex: 'מה המספר של <שם העובד> במיכפל', member: 'payroll', how: 'employee_number (שם בכל איות ↔ מספר)', out: 'השם והמספר', count: 0 },
  { id: 'labor-law', group: 'manpower', he: 'שאלת דיני עבודה / זכאות', ex: 'האם מגיע לעובד פיצויים ומה הסכום', member: 'payroll', how: 'נתוני העובד + הערכת חשב/ת השכר (Opus) מקובץ הידע; הסבר על מונח — Sonnet', out: 'תשובה, החוק והסעיף, מה זה אומר אצלנו', count: 1 },
  // ---- legal
  { id: 'case-status', group: 'legal', tool: '/legal/manage', he: 'מה קרה בתיק / מה המצב', ex: 'מה הסיפור בתיק של <שם הצד שכנגד>', member: 'lawyer', how: 'legal_case (הארכיון: הסיפור, פסק הדין, ההחלטה האחרונה, הדיון הבא)', out: 'תקציר התיק', count: 11 },
  { id: 'cases-list', group: 'legal', tool: '/legal/manage', he: 'רשימת תיקים / דיונים קרובים', ex: 'אילו תיקים פתוחים יש כרגע', member: 'lawyer', how: 'legal_cases / legal_hearings (יומן בית המשפט + המועדים שנקבעו בהחלטות)', out: 'טבלה', count: 4 },
  { id: 'legal-tasks', group: 'legal', tool: '/legal/manage', he: 'לוח הזמנים המשפטי: דיונים ומשימות מההחלטות', ex: 'מה המשימות הפתוחות שלנו בבתי המשפט החודש', member: 'lawyer', how: 'legal_tasks (מועדים להגשה / לביצוע ומועדי מעקב שנקראו מההחלטות, כל תאריך נבדק מול טקסט המסמך) + legal_hearings', out: 'טבלה לפי תאריך; הלשונית "לוח זמנים" בניהול משפטי מסמנת משימה כבוצעה', count: 0 },
  { id: 'papers', group: 'legal', tool: '/legal/manage', he: 'מסמך מהתיק (כתב תביעה, פסק דין)', ex: 'אני צריך את כתב התביעה בתיק <מספר התיק>', member: 'lawyer', how: 'legal_documents → הקובץ מהארכיון', out: 'קישור למסמך', count: 2 },
  { id: 'legal-draft', group: 'legal', he: 'ניסוח מסמך משפטי (תגובה, בקשה, כתב הגנה, מכתב התראה)', ex: 'תנסח תגובה לבית המשפט בתיק <מספר התיק> לעיכוב ההליכים', member: 'drafter', how: 'עובדות התיק מהארכיון (legal_case עם כל המסמכים, legal_document של המסמך שעונים עליו) → עו"ד מנסח/ת (Opus) כותב/ת את המסמך → Google Doc בתיקיית הדרייב (Word / PDF דרך הצ׳אט); הכפתור "לעבוד עם המנסח/ת" מעביר את הצ׳אט לעבודה ישירה על המסמך', out: 'סיכום הטיוטה (מה המסמך עושה, מה להשלים), קישורים למסמך, הכפתור לעבודה ישירה', count: 0 },
  { id: 'legal-advice', group: 'legal', he: 'הערכה משפטית (פלילי / מסחרי / מיסים)', ex: '<אחד הבעלים> כנראה ייכנס למעצר בית — מה עושים עם הדיונים', member: 'lawyer', how: 'עובדות מהארכיון + הערכה משפטית כללית (Opus) בהתמחות לפי המילים, עם משפט סיום קבוע', out: 'הערכה מסומנת, אינה תחליף לעו"ד', count: 1 },
  // ---- stock and purchasing
  { id: 'orders', group: 'stock', he: 'רשימת הזמנה / שינוי כמויות / חוסרים', ex: 'תוריד את העגבניות ל-5', member: 'analyst', how: 'בעמוד רשימת ההזמנה: order_list + הצעת שינוי לאישור; shortages; item_patterns', out: 'הצעה לאישור / רשימה', count: 2 },
  // ---- the system itself
  { id: 'team-map', group: 'system', he: 'מי בצוות ה-AI ואיך הוא עובד', ex: 'מי בצוות ה-AI ואיך הוא עובד', member: 'system', how: 'תשובה קבועה בלי מודל (lib/teamMap.js) + תרשים', out: 'טבלת הצוות, השלבים, המודלים', count: 3 },
  { id: 'request-map', group: 'system', he: 'מפת הבקשות (הרשימה הזו)', ex: 'מפת הבקשות', member: 'system', how: 'תשובה קבועה בלי מודל (lib/requestMap.js), לסופר-אדמין בלבד', out: 'הטבלה הזו', count: 0 },
  { id: 'team-rule', group: 'system', he: 'כלל קבוע לצוות / שינוי התנהגות', ex: 'מעכשיו תציג תמיד סכומים ללא מע"מ', member: 'gm', how: 'סופר-אדמין בלבד: משימה למנכ"ל → הצעת כלל לאישור → נשמר ב-team_rules ונשלח לכל חבר צוות', out: 'הצעה לאישור; הכלל פעיל מהשאלה הבאה', count: 4 },
  { id: 'run-job', group: 'system', he: 'הרצת עדכון מהצ׳אט (עובדים מהשיפט, שעון טאביט, סידור עבודה, ביקום, חשבוניות הדרייב) ומצב העדכון', ex: 'אנא עדכן טבלת עובדים מהשיפט', member: 'system', how: 'מיידי, בלי מודל (shared/jobCommands.js): פועל עדכון + מילות העדכון → האדמין מריץ את אותה פונקציה של הקרון (/jobs), הצ׳אט מראה התקדמות וכותב את הסיכום בסיום; "מה מצב העדכון" / "אילו עדכונים אפשר להריץ" נענים מיד. אדמין רשת בלבד', out: 'התקדמות ואז סיכום הריצה (מי נוסף, מה נמשך)', count: 0 },
  { id: 'clarify', group: 'system', he: 'בקשה חסרה (למי? איזה סכום?)', ex: 'תשלם לו 5,000', member: 'ceo', how: 'המנכ"ל שואל שאלת הבהרה אחת; התשובה בצ׳אט ממשיכה', out: 'שאלת הבהרה', count: 2 },
];

/** The tools — the app's pages a request can be sent to with a link under the answer (owner 2026-12-05: "if the best is a tool, process the
 * answer, send it back with the link to the tool"). path → the name. A type's `tool` names one of these. */
export const TOOLS = {
  '/bank/lines': { he: 'תנועות בנק', en: 'Bank lines' },
  '/accounting/bank-recon': { he: 'דוח התאמת בנק מפורט', en: 'Detailed bank reconciliation' },
  '/accounting/bank-missing': { he: 'תנועות בנק חסרות בספרים', en: 'Bank moves missing from the books' },
  '/accounting/statement-recon': { he: 'התאמת כרטסות', en: 'Statement reconciliation' },
  '/payments': { he: 'תשלומים', en: 'Payments' },
  '/cheques': { he: 'שיקים לפרעון', en: 'Cheques payable' },
  '/invoices': { he: 'ארכיון חשבוניות', en: 'Invoice archive' },
  '/invoices/tracking': { he: 'מעקב חשבוניות ספקים', en: 'Supplier invoice tracking' },
  '/legal/manage': { he: 'ניהול משפטי', en: 'Legal management' },
  '/system': { he: 'סטטוס מערכת', en: 'System status' },
};
export const toolLabel = (path, lang = 'he') => TOOLS[path]?.[lang === 'en' ? 'en' : 'he'] ?? null;

/**
 * The map as the CEO reads it (one line per type the user may ask for; owner 2026-12-05: "the CEO uses that map when analyzing the
 * request and, if it fits, follows the process"): id, the type, the member, what the system does, the tool when there is one.
 */
export function ceoMapLines(allowedMembers) {
  const ok = new Set([...(allowedMembers || []), 'gm']);
  return REQUEST_TYPES
    .filter((t) => ok.has(t.member) && t.group !== 'system')
    .map((t) => `- ${t.id} (${t.member}): ${t.he} — ${t.how}${t.tool ? ` · tool ${t.tool}` : ''}`)
    .join('\n');
}

export const GROUPS = {
  he: { sales: 'מכירות וביצועים', cards: 'קופה, אשראי ומע"מ', bank: 'בנק', books: 'הנהלת חשבונות', cheques: 'שיקים', payments: 'תשלומים', manpower: 'כוח אדם ושכר', legal: 'משפטי', stock: 'מלאי ורכש', system: 'המערכת עצמה' },
  en: { sales: 'Sales and performance', cards: 'Register, cards and VAT', bank: 'Bank', books: 'Bookkeeping', cheques: 'Cheques', payments: 'Payments', manpower: 'Manpower and payroll', legal: 'Legal', stock: 'Stock and purchasing', system: 'The system itself' },
};
const MEMBER = { he: { analyst: 'אנליסט/ית', bookkeeper: 'מנהל/ת חשבונות', cpa: 'רו"ח', payroll: 'חשב/ת שכר', lawyer: 'עו"ד', drafter: 'עו"ד מנסח/ת', gm: 'מנכ"ל', ceo: 'מנכ"ל', system: 'המערכת' }, en: { analyst: 'analyst', bookkeeper: 'bookkeeper', cpa: 'CPA', payroll: 'payroll', lawyer: 'lawyer', drafter: 'legal writer', gm: 'GM', ceo: 'CEO', system: 'system' } };

const Q = /מפת (ה)?בקשות|רשימת (ה)?בקשות|סוגי (ה)?בקשות|מה אפשר לבקש|מה (אתה|אתם|המערכת) (יודע|יודעים|יודעת) לעשות|אילו בקשות|request map|request types|list of requests|what can (you|the system|it) do|what requests/i;
/** Is this a request for the request map (the list of request types and what each one makes the system do)? */
export const isRequestMapQuestion = (q) => Q.test(String(q || ''));

/** The map as the chat shows it (the super admin only; the caller checks): an intro and one table per group. */
export function requestMapAnswer(lang = 'he', { asOf = '2026-12-05' } = {}) {
  const l = lang === 'en' ? 'en' : 'he';
  const total = REQUEST_TYPES.reduce((s, t) => s + t.count, 0);
  const intro = l === 'he'
    ? `מפת הבקשות של ג'ויה — ${REQUEST_TYPES.length} סוגי בקשות, מתוך ${total} שאלות שנשאלו עד ${asOf} ו-188 שאלות הבדיקה של המערכת. לכל סוג: דוגמה, מי בצוות מטפל, מה המערכת עושה (החישובים, העמודים, התהליך) ומה מקבלים. "נשאל" = כמה פעמים עד כה (0 = רק בבדיקות). כל בקשה עוברת קודם במנכ"ל (הבהרה, משימות), ואז בכותב/ת.`
    : `Joya's request map — ${REQUEST_TYPES.length} request types, from ${total} questions asked up to ${asOf} and the 188 test questions. For each: an example, the team member, what the system does (calculations, pages, process) and what you get. "asked" = how many times so far (0 = tests only). Every request goes through the CEO first (clarification, tasks), then the Writer.`;
  const cols = l === 'he' ? ['סוג הבקשה', 'דוגמה', 'מי מטפל', 'מה המערכת עושה', 'מה מקבלים', 'נשאל'] : ['Request type', 'Example', 'Member', 'What the system does', 'What you get', 'Asked'];
  const parts = [intro];
  for (const g of Object.keys(GROUPS.he)) {
    const rows = REQUEST_TYPES.filter((t) => t.group === g);
    if (!rows.length) continue;
    parts.push('', `${GROUPS[l][g]}:`, `| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...rows.map((t) => `| ${t.he} | ${t.ex} | ${MEMBER[l][t.member]} | ${t.how} | ${t.out} | ${t.count} |`));
  }
  parts.push('', l === 'he' ? 'הרשימה מתעדכנת עם כל יכולת חדשה (hq/lib/requestMap.js); המספרים נכונים לתאריך שלמעלה.' : 'The list is updated with every new capability (hq/lib/requestMap.js); the counts are as of the date above.');
  return parts.join('\n');
}
