// The AI team describes itself (owner 2026-12-04: "I want the AI team to be transparent — if I'm asking to map the team it should
// answer, and even use graphics to describe how it works"). Pure: no DB, no AI. The server (src/services/ai.js ask) answers a
// question about the team AT ONCE from this file — the text below (built from the same member facts the runner's roster uses) and
// meta.teamMap = true, which the chat turns into a drawing (client/TeamMap.js). No model call, no cost. Used by the server, the
// runner's roster (runner/team/roster.js spreads MEMBERS into ROLES) and the tests.

/** The public facts of every member — one source for the roster, the map text and the drawing. */
export const MEMBERS = {
  gm: { id: 'gm', team: 'management', badge: { he: 'מנכ"ל', en: 'GM' }, groups: null, access: 'any', advice: false },
  // the analytics team (owner 2026-12-04): performance questions about finance, manpower, inventory and procurement; knows Beecomm,
  // the shifts and the bank; of the books only the seven analysis calcs (`calcs`); consults the CPA (`consults`) when an analysis
  // question asks for a judgement about the books or tax — the CPA writes the assessment on the analyst's data
  analyst: { id: 'analyst', team: 'analytics', badge: { he: 'אנליסט/ית', en: 'Analyst' }, groups: ['performance', 'stock', 'manpower', 'cards', 'bank'], calcs: ['finance_status', 'pnl', 'branch_costs', 'sales_vs_books', 'spending', 'cash_position', 'supplier_invoices'], access: 'any', advice: true, consults: 'cpa' },
  cpa: { id: 'cpa', team: 'accounting', badge: { he: 'רו"ח', en: 'CPA' }, groups: ['finance', 'bank', 'cards'], access: 'admin', advice: true },
  bookkeeper: { id: 'bookkeeper', team: 'accounting', badge: { he: 'מנהל/ת חשבונות', en: 'Bookkeeper' }, groups: ['finance', 'bank', 'cards', 'payments'], access: 'accounting', advice: false },
  payroll: { id: 'payroll', team: 'accounting', badge: { he: 'חשב/ת שכר', en: 'Payroll accountant' }, groups: ['manpower', 'performance'], access: 'payroll', advice: true },
  lawyer: {
    id: 'lawyer',
    team: 'legal',
    badge: { he: 'עו"ד', en: 'Lawyer' },
    specialityBadge: { criminal: { he: 'פלילי', en: 'criminal' }, business: { he: 'מסחרי', en: 'business' }, tax: { he: 'מיסים', en: 'tax' } },
    groups: ['legal'],
    access: 'admin',
    advice: true,
  },
  // the legal writer (owner 2026-12-05: "an entity legal writer — a lawyer whose role is to prepare legal documents (Word / PDF),
  // responses to a legal situation that can go to lawyers / court; the best model available; I want to switch to work directly
  // with the writer to discuss and optimize the document"): drafts = the member writes a DOCUMENT (Opus) that goes to the owner's
  // Drive folder as a Google Doc (Word / PDF from there), and the chat can work on it directly with this member (no CEO in between)
  drafter: { id: 'drafter', team: 'legal', badge: { he: 'עו"ד מנסח/ת', en: 'Legal writer' }, groups: ['legal'], access: 'admin', advice: false, drafts: true },
};
export const MEMBER_IDS = Object.keys(MEMBERS);

/** May this user ask this member? (the runner falls back to the GM when not) */
export function memberAllowed(id, access = {}) {
  const r = MEMBERS[id] || MEMBERS.gm;
  if (r.access === 'any') return true;
  if (r.access === 'admin') return !!access.isAdmin;
  if (r.access === 'payroll') return !!(access.isAdmin || access.payroll);
  if (r.access === 'accounting') return !!(access.isAdmin || access.accounting || access.role === 'ACCOUNTANT');
  return false;
}

// words that say the question is about THIS team (the AI), not the restaurant's staff
const AI_WORD = /(^|[^א-ת])(AI|בינה מלאכותית|הבינה|סוכנ(ים|י|ן)|בוט(ים)?|מודל(ים)?|ג['׳’]?ויה|הצוות שלך|הצוות שלכם|הצוות של המערכת|חברי הצוות שלך)(?![א-ת])|\b(ai|agents?|bots?|models?|joya|your team|the system)\b/i;
const TEAM_Q =
  /מי (אתה|אתם|את)(?![א-ת])|מי עונה|מי ענה לי|מי (ב|מרכיב את |חברי )?ה?צוות|מפת ה?צוות|מבנה ה?צוות|איך ה?צוות (שלך |שלכם )?(עובד|בנוי|פועל)|איך (אתה|אתם|המערכת|זה) (עובד|עובדת|פועל|פועלת|בנוי)|מה (אתה|אתם) (יודע|יודעים|יכול|יכולים)|איזה (סוכנים|מודל|מודלים|חברי צוות)|(ת|ה)?(מפה|תמפה|תאר|תסביר|הצג|תראה)( לי)? את ה?צוות|who (are you|answers?|is on the team|is in the team|answered)|map (of )?the team|team (structure|map)|how (does|do) (the team|you|it|the system) work|which (agents?|models?)|what can you do|the ai team|ai agents|how are you (built|organi[sz]ed)/i;
// the restaurant's own team: staff, shifts, hours — not this
const STAFF = /מטבח|משמרת|משמרות|סניף|עובד(ים|ות)?(?![א-ת])|שעות|אתמול|היום|השבוע|החודש|מלצר|טבח|ברמן|kitchen|shifts?|branch|yesterday|hours|waiters?|cooks?/i;

/** Is this a question about the AI team itself (who answers, how it works)? */
export function isTeamQuestion(question) {
  const s = String(question || '').trim();
  if (!s || !TEAM_Q.test(s)) return false;
  if (AI_WORD.test(s)) return true;
  return !STAFF.test(s);
}

const T = {
  he: {
    intro: 'צוות ה-AI של ג\'ויה: מנכ"ל, צוות אנליטיקה (אנליסט/ית), צוות חשבונאות (רו"ח, מנהל/ת חשבונות, חשב/ת שכר) וצוות משפטי (עו"ד — פלילי, מסחרי, מיסים; עו"ד מנסח/ת — כותב/ת מסמכים משפטיים). הצוות שקוף: כל שאלה בכל צ׳אט מגיעה לחבר הצוות המתאים לפי המילים שבה (לא לפי התפריט), והתג שמתחת לכל תשובה אומר מי ענה ובאיזה אופן. התרשים שלמטה מראה את הדרך של שאלה.',
    cols: ['חבר צוות', 'צוות', 'תפקיד', 'הנתונים שהוא רואה', 'מי רשאי לשאול', 'הערכה מקצועית'],
    team: { management: 'הנהלה', analytics: 'אנליטיקה', accounting: 'חשבונאות', legal: 'משפטי' },
    job: {
      analyst: 'ניתוח ביצועים: מכירות, סועדים וממוצע לחשבון (ביקום), שעות ועלות שכר מול מכירות (טאביט), עלות מזון ורכש וספקים (הספרים), מלאי וחוסרים, סניף מול סניף, תקופה מול תקופה, "למה השתנה"; מתייעץ/ת עם רו"ח בשאלות שיקול דעת על הספרים והמס',
      gm: 'שאלות רוחב וניהול: מכירות, כוח אדם, מלאי, בין החברות; עונה כשאף מומחה לא מתאים או כששאלה נוגעת לשני צוותים',
      bookkeeper: 'עבודת הספרים: תנועות בנק, שיקים, התאמות, כרטסות, חשבוניות, השוואת כרטסת, תשלומים',
      cpa: 'שיקול דעת חשבונאי ומיסויי: מע"מ, מקדמות מס הכנסה, ניכוי במקור, מבנה החברות, חובות בין החברות, תזרים',
      payroll: 'עובדים, שעות, שכר, מי עזב ומי חדש; דיני עבודה בישראל (טופס 101, שכר מינימום, שעות נוספות, הבראה, פנסיה, פיצויים)',
      lawyer: 'ארכיון התיקים (תיקים, דיונים, מסמכים) + הערכה משפטית כללית בהתמחות שהשאלה מבקשת: פלילי / מסחרי / מיסים',
      drafter: 'ניסוח מסמכים משפטיים מתוך עובדות התיק בארכיון: תגובה לבית המשפט, בקשה (עיכוב הליכים, דחיית דיון, ביטול), כתב הגנה, מכתב התראה או תשובה לצד שכנגד — טיוטה ב-Google Doc בדרייב (Word / PDF), שאפשר להמשיך לעבוד עליה ישירות עם המנסח/ת בצ׳אט; כל טיוטה נבדקת על ידי עו"ד לפני הגשה',
    },
    groups: { gm: 'כל החישובים שהמשתמש רשאי להריץ', analyst: 'ביצועים, מלאי ורכש, כוח אדם, כרטיסים, בנק + שבעת חישובי הניתוח של הספרים (רווח והפסד, עלויות סניף, קופה מול ספרים, הוצאות, מזומן, חשבוניות ספקים, עדכניות הספרים)', bookkeeper: 'ספרים, בנק, כרטיסים, תשלומים', cpa: 'ספרים, בנק, כרטיסים', payroll: 'כוח אדם, ביצועים', lawyer: 'משפטי', drafter: 'משפטי (עובדות התיק והמסמכים)' },
    access: { any: 'כל משתמש', accounting: 'מנהל הרשת ומנהל/ת החשבונות', admin: 'מנהל הרשת', payroll: 'מי שיש לו הרשאת שכר (מנהל הרשת; מנהל סניף על הסניפים שלו)' },
    advice: { yes: 'כן', no: 'לא' },
    yours: 'לפי ההרשאות שלך אפשר לפנות ל: {list}. שאלה לחבר צוות שאינו זמין לך עונה המנכ"ל, והתג אומר למי היא הייתה.',
    flowTitle: 'איך בקשה עוברת בצוות:',
    flow: [
      '1. המנכ"ל (Fable) — מקבל את הבקשה וקורא אותה מול היסטוריית הצ׳אט (שאלת המשך לוקחת את הנושא, התקופה והמקומות מהשאלה הקודמת). כשחסר משהו הכרחי — מי, איזה סכום, איזו קריאה — הוא שואל שאלת הבהרה אחת; התשובה שלכם בצ׳אט ממשיכה את הטיפול (ואף פעם לא שתי הבהרות ברצף). אחרת הוא מרכיב את הצוות: משימה לכל חבר צוות שנדרש (לרוב אחד; עד ארבעה), עם התקופה, המקומות ומה להחזיר. פנייה מפורשת ("רו"ח, …", "אנליסט, …") וכללי המילים (מכירות ומלאי — לאנליסט/ית, שיקים והתאמות — להנה"ח, עובדים ושכר — לחשב/ת השכר, תיקים — לעו"ד) הם הרמז שלו.',
      '2. המשימות (Sonnet, במקביל, עד דקה לכל אחת) — כל חבר צוות מתכנן אילו חישובים דרושים למשימה שלו (רק מתוך רשימת החישובים שלו), המערכת מחשבת מהמקורות (API של האדמין, חשבשבת, הבנק, הארכיונים); מומחה שהתבקש לכך מוסיף הערכה מקצועית: הסבר על מונח ב-Sonnet, הערכה על המקרה שלנו ב-Opus (עד 40 ביום למשתמש), מתוך קובץ ידע של התפקיד (טיוטה שעדיין לא נבדקה) ועם משפט סיום קבוע. שאלת ניתוח שמבקשת שיקול דעת על הספרים או המס — האנליסט/ית מביא/ה את הנתונים ורו"ח כותב/ת את ההערכה. בקשה לכתוב מסמך משפטי ("תנסח תגובה לבית המשפט בתיק …", "תכין מכתב התראה") — עו"ד מנסח/ת אוסף/ת את עובדות התיק מהארכיון וכותב/ת את המסמך ב-Opus (עד ארבע דקות): הטיוטה נשמרת כ-Google Doc בתיקיית הדרייב, ומתחת לתשובה יש קישורים (Google Docs, Word, PDF) וכפתור "לעבוד עם המנסח/ת" — מרגע הלחיצה כל הודעה בצ׳אט הולכת ישירות למנסח/ת (בלי המנכ"ל) עם המסמך הנוכחי: דיון, שינויים ושיפורים נשמרים באותו מסמך, עד "סיום העבודה על המסמך".',
      '3. המיזוג — כשרצו כמה משימות (או אחת נכשלה) המנכ"ל אוסף את התוצאות, מסיר כפילויות, ויכול להזמין סבב שני (משימות חדשות למי שרלוונטי) כשחסר משהו שהבקשה דורשת. לכל היותר שני סבבים.',
      '4. הכותב/ת (Fable) — מקבל/ת את הבקשה, את היסטוריית הצ׳אט (השאלות הקודמות עם התשובות שקיבלתם), הערות המנכ"ל, כל התוצאות וההערכות, וכותב/ת תשובה אחת שלמה: כל חלק של הבקשה נענה (וחלק שאין לו נתונים — נאמר מה חסר ואיך משיגים אותו); שאלה שחוזרת על שאלה קודמת מקבלת את מה שחסר בתשובה הקודמת, לא את אותה תשובה שוב; רשימה שלא נכנסת לצ׳אט (או בקשה לקובץ / אקסל) — הכותב/ת מבקש/ת מהמערכת קובץ Google Sheet עם כל השורות (לשונית לכל רשימה, שורת כותרת, מספרים ותאריכים אמיתיים) והקישור מופיע מתחת לתשובה. הכותב/ת חותם/ת על התשובה: כשחלק מהבקשה חסר בתוצאות ומישהו בצוות יכול להביא אותו, הכותב/ת מחזיר/ה את זה למנכ"ל, המנכ"ל מזמין את המשימות המשלימות (סבב השלמה אחד), והכותב/ת כותב/ת שוב עם הכול; קודם מה ששאלתם, בלי חזרות, כל מספר מהתוצאות, ההערכות תחת הכותרת שלהן. המספרים נבדקים מול התוצאות; מספר שלא נמצא בהן מסומן כלא מאומת. מתחת לתשובה תג "ענה: …" (חבר הצוות, או "מנכ"ל עם …" כשכמה עבדו) והאופן; ריחוף על התג מראה את המודלים והעלות של כל שלב.',
    ],
    models: 'המודלים: המנכ"ל והכותב/ת — Fable (המודל החזק ביותר, בלי חשיבה ארוכה); משימות — Sonnet; הערכה מקצועית וניסוח מסמך משפטי — Opus (הסבר — Sonnet). העלות לפי חבר צוות ולפי שלב נראית בכרטיס "הצוות" בעמוד סטטוס מערכת.',
    where: 'יש צ׳אט אחד לכל השאלות (פריט התפריט צ׳אט); מכל עמוד אחר הכפתור הצף מוביל אליו. הבקשה עצמה מחליטה מי מטפל.',
  },
  en: {
    intro: "Joya's AI team: a GM, an analytics team (an analyst), an accounting team (CPA, bookkeeper, payroll accountant) and a legal team (a lawyer — criminal, business, tax; a legal writer who drafts legal documents). The team is transparent: every question in every chat goes to the right member by its words (not by the menu), and the badge under each answer says who answered and how. The drawing below shows the way of a question.",
    cols: ['Member', 'Team', 'Job', 'Data it sees', 'Who may ask', 'Professional assessment'],
    team: { management: 'management', analytics: 'analytics', accounting: 'accounting', legal: 'legal' },
    job: {
      analyst: 'Performance analysis: sales, diners and average check (Beecomm), hours and labor cost against sales (Tabit), food cost, purchasing and suppliers (the books), stock and shortages, branch vs branch, period vs period, "why did it change"; consults the CPA on judgement questions about the books and tax',
      gm: 'Cross-area and management questions: sales, manpower, stock, inter-company; answers when no expert fits or a question touches two teams',
      bookkeeper: 'The work of the books: bank lines, cheques, reconciliations, ledger cards, invoices, statement compare, payments',
      cpa: 'Accounting and tax judgement: VAT, income-tax advances, withholding, company structure, inter-company debts, cash flow',
      payroll: 'Employees, hours, wages, leavers and newcomers; Israeli labor law (form 101, minimum wage, overtime, הבראה, pension, severance)',
      lawyer: 'The court archive (cases, hearings, papers) + a general legal assessment in the speciality the question asks for: criminal / business / tax',
      drafter: 'Drafts legal documents from the case facts in the archive: a response to the court, a motion (stay of proceedings, postponing a hearing, cancellation), a statement of defence, a warning letter or a reply to the other side — a draft as a Google Doc in Drive (Word / PDF) that you can go on working on directly with the writer in the chat; every draft is checked by a lawyer before filing',
    },
    groups: { gm: 'every calculation the user may run', analyst: 'performance, stock and purchasing, manpower, cards, bank + the seven analysis calcs of the books (P&L, branch costs, register vs books, spending, cash, supplier invoices, books freshness)', bookkeeper: 'books, bank, cards, payments', cpa: 'books, bank, cards', payroll: 'manpower, performance', lawyer: 'legal', drafter: 'legal (the case facts and the papers)' },
    access: { any: 'every user', accounting: 'the chain admin and the accountant', admin: 'the chain admin', payroll: 'payroll access (the chain admin; a branch manager for their branches)' },
    advice: { yes: 'yes', no: 'no' },
    yours: 'With your access you can ask: {list}. A question to a member not available to you is answered by the GM, and the badge says who it was for.',
    flowTitle: 'How a request moves through the team:',
    flow: [
      '1. The CEO (Fable) — takes the request and reads it against the chat history (a follow-up takes its subject, period and places from the earlier question). When something essential is missing — who, which amount, which reading — it asks one clarifying question; your reply in the chat continues the work (never two clarifications in a row). Otherwise it assembles the team: a task for every member needed (usually one; at most four), with the period, the places and what to return. An explicit address ("CPA, …", "analyst, …") and the word rules (sales and stock → the analyst, cheques and reconciliations → the bookkeeper, employees and wages → the payroll accountant, cases → the lawyer) are its hint.',
      '2. The tasks (Sonnet, in parallel, up to a minute each) — every member plans which calculations its task needs (only from its own list), the system computes them from the sources (the admin API, Hashavshevet, the bank, the archives); an expert asked for it adds a professional assessment: an explanation of a term on Sonnet, an assessment of our own case on Opus (up to 40 a day per user), from the role\'s knowledge file (a draft not yet checked) and with a fixed closing line. An analysis question that asks for a judgement about the books or tax: the analyst brings the data and the CPA writes the assessment. A request to write a legal document ("draft a response to the court in case …", "prepare a warning letter"): the legal writer collects the case facts from the archive and writes the document on Opus (up to four minutes); the draft is saved as a Google Doc in the Drive folder, and under the answer are links (Google Docs, Word, PDF) and a button "work with the writer" — from that click every chat message goes straight to the writer (no CEO) with the current document: discussion, changes and improvements are saved in the same document, until "finish working on the document".',
      '3. The merge — when several tasks ran (or one failed) the CEO collects the results, drops duplicates, and can order a second round (new tasks for whoever is relevant) when something the request needs is missing. Two rounds at most.',
      '4. The Writer (Fable) — gets the request, the chat history (the earlier questions with the answers you got), the CEO\'s notes, every result and assessment, and writes one COMPLETE answer: every part of the request is answered (a part with no data says what is missing and how to get it); a question that repeats an earlier one gets what the earlier answer lacked, never the same answer again; a list that does not fit the chat (or a request for a file / Excel) makes the Writer ask the system for a Google Sheet with every row (a tab per list, a header row, real numbers and dates) whose link appears under the answer. The Writer signs the answer off: when a part of the request is missing from the results and a member can bring it, the Writer sends it back to the CEO, the CEO orders the completing tasks (one completion round), and the Writer writes again with everything; first what you asked, no repetition, every number from the results, the assessments under their titles. The numbers are checked against the results; a number not found there is marked unverified. Under the answer the badge "Answered by: …" (the member, or "CEO with …" when several worked) and the mode; hovering it shows the models and the cost of each step.',
    ],
    models: 'The models: the CEO and the Writer — Fable (the most capable model, no long thinking); tasks — Sonnet; professional assessment and legal drafting — Opus (explanation — Sonnet). The cost per member and per step is in the "team" card on the System status page.',
    where: 'There is one chat for every question (menu item Chat); the floating button on every other page leads to it. The request itself decides who handles it.',
  },
};

/** The team's answer about itself, as the chat shows it (text + one Markdown table). access: the asking user's rights. */
export function teamMapAnswer(lang = 'he', access = {}) {
  const l = lang === 'en' ? 'en' : 'he';
  const s = T[l];
  const row = (m) => [m.badge[l] + (m.specialityBadge ? ` (${Object.values(m.specialityBadge).map((x) => x[l]).join(' / ')})` : ''), s.team[m.team], s.job[m.id], s.groups[m.id], s.access[m.access], s.advice[m.advice ? 'yes' : 'no']];
  const table = [s.cols, s.cols.map(() => '---'), ...MEMBER_IDS.map((id) => row(MEMBERS[id]))].map((r) => `| ${r.join(' | ')} |`).join('\n');
  const mine = MEMBER_IDS.filter((id) => memberAllowed(id, access)).map((id) => MEMBERS[id].badge[l]);
  return [s.intro, '', table, '', s.yours.replace('{list}', mine.join(', ')), '', s.flowTitle, ...s.flow, '', s.models, s.where].join('\n');
}
