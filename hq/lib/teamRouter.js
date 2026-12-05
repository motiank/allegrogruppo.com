// Which team member answers a question (owner 2026-12-03: the team — GM, bookkeeper, CPA, payroll accountant, lawyer; since
// 2026-12-04 the analyst too — is invisible; the question's WORDS choose the member, not the menu area: people ask bank questions from the stock
// chat). Pure: no DB, no model. Used by the runner (runner/runner.js) before the planner, and by the tests.
//
// Order: (1) an address at the start ("רו"ח, …", "עו"ד …", "@gm") wins; (2) the domain words — legal first, then the
// books / bank / cheques (they win over employee words: "the cheques of the employees" is the bookkeeper's), then
// manpower, then performance / stock (the analyst's since 2026-12-04; a books word next to them keeps the analyst, who has the
// books' analysis calcs, unless the question is about the bookkeeper's own things — cheques, reconciliation, invoices,
// statements; an analysis question that asks for a judgement about the books or tax gets adviser = 'cpa': the CPA writes the
// assessment on the analyst's data); (3) no domain word: a short follow-up keeps the member of the chat's
// last answer, else the AREA's default member; (4) nothing → null = ask the model (runner/team/router.js, Haiku).
// A member the user may not ask falls back to the GM (runner/team/roster.js roleAllowed) — the GM has every part.
//
// mode: 'data' = numbers and facts (the normal plan → compute → write); 'advice' = a professional question that needs no
// data ("מה זה טופס 101"); 'both' = data first, then the expert's opinion on it. depth: 'explain' (what a term or a
// procedure is — Sonnet) / 'assess' (a judgement on our own case, a risk, a recommendation — Opus).

const H = (s) => new RegExp(s, 'iu');

// (1) an address at the start of the question, or "@name" anywhere
const ADDRESS = [
  // an abbreviation needs its quote mark: "עוד" is not עו"ד, "רוח" is not רו"ח
  ['cpa', H(String.raw`^\s*(רו["”״'׳’]ח|רואה חשבון|רואת חשבון|cpa|accountant)[\s,:!-]|@(רו["”״'׳’]?ח|cpa)`)],
  // the legal writer (2026-12-05) before the lawyer: "עו"ד מנסח" starts like "עו"ד"
  ['drafter', H(String.raw`^\s*(עו["”״'׳’]ד מנסח(ת)?|מנסח(ת)?|legal writer|drafter)[\s,:!-]|@(מנסח(ת)?|drafter|legal ?writer)`)],
  ['lawyer', H(String.raw`^\s*(עו["”״'׳’]ד|עורך דין|עורכת דין|lawyer|attorney)[\s,:!-]|@(עו["”״'׳’]?ד|lawyer)`)],
  ['payroll', H(String.raw`^\s*(חשב(ת)? שכר|חשבת שכר|payroll)[\s,:!-]|@(חשב שכר|payroll)`)],
  ['bookkeeper', H(String.raw`^\s*(הנה["”״'׳’]ח|מנהל(ת)? חשבונות|bookkeeper)[\s,:!-]|@(הנה["”״'׳’]?ח|bookkeeper)`)],
  ['gm', H(String.raw`^\s*(מנכ["”״'׳’]?ל|gm)[\s,:!-]|@(מנכ["”״'׳’]?ל|gm)`)],
  ['analyst', H(String.raw`^\s*(אנליסט(ית)?|analyst)[\s,:!-]|@(אנליסט(ית)?|analyst)`)],
];

// (2) domain words. Hebrew letters are not \w for the regex, so "(?![א-ת])" ends a Hebrew word.
const W = String.raw;
// the start of a Hebrew word, with the one- or two-letter prefixes (ב, ה, ל, מ, ו, ש, כש…) allowed: "בתיק" and "ובתיק" are the
// word תיק, "אפשר" is not פש"ר and "מתיקון" is not תיק (the word's end is checked by the caller's (?![א-ת]))
const B = W`(^|[^א-ת])(?:[בהלמושכ]{1,2})?`;
const LEGAL = H(W`תביע(ה|ות)|` + B + W`תיק(ים)?(?![א-ת])|פסק(י)? (ה)?דין|פסה["”״'׳’]?ד|בית (ה)?משפט|בית (ה)?דין|נט המשפט|` + B + W`דיון(ים)?(?![א-ת])|כתב (ה)?(תביעה|הגנה|אישום)|` + B + W`שופט|ערעור|מעצר|חקירה|משטרה|הסדר טיעון|צו (מניעה|עיקול)|` + B + W`עיקול|` + B + W`פש["”״'׳’]ר(?![א-ת])|` + B + W`חדל["”״'׳’]?ת(?![א-ת])|הוצאה לפועל|הוצל["”״'׳’]?פ|` + B + W`תובע|` + B + W`נתבע|` + B + W`בורר|` + B + W`פשרה|lawsuit|court|verdict|hearing|indictment|arrest|appeal|plaintiff|defendant|litigation|legal`);
// a request to WRITE a legal document (the legal writer, 2026-12-05): a writing verb + a document the court or the other side gets.
// "תן לי את כתב התביעה" (fetch a paper) and "מה כתוב בפסק הדין" stay the lawyer's: no writing verb.
const DRAFT_VERB = H(W`(^|[^א-ת])(?:[וש])?(תכתוב|תכתבי|נכתוב|כתוב|כתבי|תנסח|תנסחי|ננסח|נסח|נסחי|תכין|תכיני|נכין|הכן|הכיני|הכנת|הכנה|ניסוח|טיוטה|טיוטת|כתיבת|לנסח|לכתוב|להכין)(?![א-ת])|\b(draft|write|prepare|compose)\b`);
const LEGAL_DOC = H(W`תגובה(?![א-ת])|תשובה ל(בית|בקשה|תביעה|מכתב|התראה)|כתב (הגנה|תשובה|תביעה|ערעור|טענות)|` + B + W`בקשה ל(עיכוב|ביטול|דחיי?ת|הארכת|סילוק|מחיקת|עיון|פטור)|עיכוב (ה)?הליכים|לעכב (את )?(ה)?הליכים|` + B + W`בקשה (ל|מ)?בית (ה)?משפט|` + B + W`בקשה ב?תיק|` + B + W`ערעור|` + B + W`התנגדות|` + B + W`השגה(?![א-ת])|מכתב (התראה|דרישה|תשובה|לעו["”״'׳’]ד|לצד)|מכתב ל(בית|ב["”״'׳’]כ|עו)|` + B + W`התראה(?![א-ת])|` + B + W`תצהיר|` + B + W`סיכומים(?![א-ת])|` + B + W`הסדר (טיעון|פשרה)|מסמך משפטי|מסמכים משפטיים|(תשובה|תגובה|מענה|מכתב) משפטי(ת)?(?![א-ת])|לעצור (את )?(ה)?הליכים|עצירת (ה)?הליכים|` + B + W`הודעה לבית|` + B + W`עמדה לבית|\b(motion|brief|response to the court|statement of (defen[cs]e|claim)|appeal|objection|affidavit|warning letter|demand letter|legal (document|letter|reply|response)|reply to the (court|claim|lawyer))\b`);

const CRIMINAL = H(W`מעצר|חקירה|משטרה|כתב אישום|הסדר טיעון|פלילי|עביר(ה|ות)|נאשם|פרקליט|תביעה פלילית|שחרור בערובה|ערובה|criminal|arrest|indictment|police|prosecut|bail|offen[cs]e`);
const TAX = H(W`מס הכנסה|מע["”״'׳’]?מ(?![א-ת])|רשות המיסים|רשות המסים|פקיד שומה|שומ(ה|ות)(?![א-ת])|השגה|מקדמות|ניכוי במקור|מיסים|מיסוי|ביטוח לאומי|tax|vat|assessment`);
const BOOKS = H(W`ספרים(?![א-ת])|בספרים|הנהלת חשבונות|הנה["”״'׳’]?ח|חשבשבת|כרטסת|כרטיס (חשבון|ספק|לקוח)|פקוד(ת|ות) יומן|מאזן|רווח והפסד|רו["”״'׳’]?ה(?![א-ת])|גיול|חוב(ות)?(?![א-ת])|ספק(ים)?(?![א-ת])|חשבונית|חשבוניות|התאמ(ת|ות) בנק|שיק(ים)?(?![א-ת])|שקים|צ['׳’]?ק(ים)?(?![א-ת])|שקל["”״'׳’]?פ|שק["”״'׳’]?לפ|מע["”״'׳’]?מ(?![א-ת])|ניכוי במקור|מספר(י)? הקצאה|פריוריטי|מאזן בוחן|תזרים|חברות הקבוצה|בעלי מניות|דיבידנד|משיכ(ת|ות) בעלים|מס חברות|מס הכנסה|מקדמות|מיסוי|מיסים|הלוואו?ת|dividend|invoice|ledger|reconcil|cheque|checks?(?! (in|out))|aging|supplier|trial balance|p&l|profit|cash ?flow|intercompany|withholding|books`);
const BANK = H(W`בנק(?![א-ת])|בבנק|חשבון (ה)?בנק|עו["”״'׳’]?ש|הפקד|נכנס לחשבון|יכנס לחשבון|ייכנס|העבר(ה|ות)(?![א-ת])|הוראת קבע|הוראות קבע|מקס(?![א-ת])|מקס איט|ישראכרט|אמריקן אקספרס|אמקס|חברות האשראי|כרטיסי אשראי|אשראי(?![א-ת])|wolt|וולט|bank|deposit|transfer|standing order|credit card|card compan`);
const PAYMENTS = H(W`^\s*(ת)?שלם ל|תשלם|שלם ל|תזיז (את )?(ה)?תשלום|בטל (את )?(ה)?תשלום|תשלומים מתוכננים|העברות מתוכננות|מה לשלם|תשלומים (ל)?(היום|השבוע|החודש)|\bpay (to|the)|planned payments|payments due`);
const MANPOWER = H(W`עובד(ים|ת|ות)?(?![א-ת])|מלצר|טבח|שף(?![א-ת])|ברמן|משמר(ת|ות)|שעות (עבודה|נוספות)|שעות נוספות|שכר(?![א-ת])|תלוש|מיכפל|שקלולית|נוכחות|שעון|סידור עבודה|כו?ח אדם|כ["”״'׳’]?א(?![א-ת])|מי עזב|עזב(ו)?(?![א-ת])|התפטר|פיטור|פוטר|טופס 101|101(?!\d)|פיצויים|הבראה|חופש(ה|ת)|מחלה|פנסיה|הודעה מוקדמת|גמר חשבון|שכר מינימום|מינימום|צו הרחבה|employee|staff|waiter|cook|chef|shift|wage|salary|payroll|attendance|overtime|severance|pension|vacation|sick|hiring|fired`);
const PERFORMANCE = H(W`הכנס(ה|ות)(?![א-ת])|מכירות|מכרנו|פדיון|מחזור(ים)?(?![א-ת])|סועדים|ממוצע ל(יום|סועד|חשבון)|דשבורד|ביצועי(ם)?(?![א-ת])|עמוס(ה|ים|ות)?(?![א-ת])|busiest|קופה|ביקום|beecomm|revenue|sales|diners|dashboard|performance|תן ביס|10bis|סודקסו|מולטיפס|הקפה(?![א-ת])|טיפים|tips|מנות|dish`);
const STOCK = H(W`הזמנ(ה|ות)(?![א-ת])|רשימת (ה)?הזמנ|מלאי|חוסר(ים)?(?![א-ת])|מצרכים|רכש|order list|stock|inventory|shortage|purchas`);
// analysis words of their own (no sales word needed): prices, margins, trends, KPIs, "why did it fall" — the analyst's
const ANALYTICS = H(W`מחיר(ים)?(?![א-ת])|תמחור|רווחיות|שולי רווח|מרווח|מגמ(ה|ות)(?![א-ת])|למה (ירד|עלה|ירדו|עלו|השתנה|השתנו)|מדד(ים)?(?![א-ת])|kpi|ניתוח|נתח (את|לי)|עלות (מזון|שכר|סחורה)|food cost|labor cost|prime cost|פוד קוסט|לפי סניף|בין הסניפים|סניף מול|trend|margin|pric(e|ing)|analy[sz]|why did|per branch|branch vs`);
// the bookkeeper's own things: with these a books / bank question stays the bookkeeper's even next to a sales word
const BOOKS_ONLY = H(W`שיק(ים)?(?![א-ת])|שקים|צ['׳’]?ק(ים)?(?![א-ת])|שקל["”״'׳’]?פ|שק["”״'׳’]?לפ|התאמ(ה|ת|ות)(?![א-ת])|כרטסת|כרטיס (חשבון|ספק|לקוח)|חשבונית|חשבוניות|מספר(י)? הקצאה|פריוריטי|פקוד(ת|ות) יומן|תנועות (ה)?בנק|דף (ה)?בנק|הוראת קבע|הוראות קבע|העבר(ה|ות)(?![א-ת])|cheque|checks?(?! (in|out))|reconcil|invoice|statement|ledger|journal|standing order|transfer`);

// mode and depth
const ADVICE = H(W`האם (מותר|חייב(ים)?|צריך|אפשר|כדאי|מגיע|חוקי|נכון)|מה (החוק|הדין|הסיכון|הסיכונים|כדאי|עדיף|ההשלכות|המשמעות|ההליך|הפרוצדורה|האפשרויות|הזכויות|החובות|עושים|לעשות)|איך (מחשבים|לחשב|נוהגים|כדאי|צריך|מתמודדים|להתמודד|עובד(ת)? ה?חוק)|מה עושים|מה לעשות|תעזור לי|עזור לי|תעזרי לי|איך בונים|מה חשוב|help me|how to build|חוקי(ת)?(?![א-ת])|על פי (ה)?חוק|לפי (ה)?חוק|ייעוץ|יעוץ|המלצה|תמליץ|תייעץ|תסביר|הסבר(?![א-ת])|מה זה|מהו(?![א-ת])|מהי(?![א-ת])|מה ההבדל|מה המשמעות|זכאי|זכאות|מגיע ל|חובה(?![א-ת])|is it (legal|allowed|required|ok)|what (is|are) the (law|rules?|risks?|options?|procedure)|what (is|does) .* mean|how (do|should) (i|we)|should (i|we)|advi[cs]e|recommend|explain|what to do|entitled`);
const EXPLAIN_ONLY = H(W`^(מה זה|מהו|מהי|מה ההבדל בין|מה המשמעות של|תסביר( לי)?( מה זה)?|הסבר( לי)?|what is|what does .* mean|explain)(?![א-ת])`);
const ASSESS = H(W`האם (מגיע|כדאי|חייב|צריך|מותר|אפשר|חוקי|נכון)|מה (הסיכון|הסיכונים|כדאי|עדיף|ההשלכות|עושים|לעשות)|איך (להתמודד|מתמודדים|כדאי|צריך)|תמליץ|המלצה|מה לעשות|שלנו(?![א-ת])|אצלנו|במקרה שלנו|should (i|we)|risk|recommend|what to do|our case|in our`);

const AREA_DEFAULT = { ACCOUNTING: 'bookkeeper', BANK: 'bookkeeper', PAYMENTS: 'bookkeeper', MANPOWER: 'payroll', LEGAL: 'lawyer', PERFORMANCE: 'analyst', STOCK: 'analyst', GM: 'gm', CHAT: 'gm' };

export const ROLE_IDS = ['gm', 'analyst', 'bookkeeper', 'cpa', 'payroll', 'lawyer', 'drafter'];

/** Is this a request to write a legal document (the legal writer's)? A writing verb and a document the court / the other side gets. */
export const isDraftRequest = (q) => {
  const s = String(q || '');
  // "מה כתוב בכתב ההגנה" asks what a paper says — a question, not a request to write
  return DRAFT_VERB.test(s) && LEGAL_DOC.test(s) && !/^\s*(מה|למה|איפה|מתי|האם|מי|כמה|what|where|when|is|does|who)\b/i.test(s);
};

function speciality(s) {
  if (CRIMINAL.test(s)) return 'criminal';
  if (TAX.test(s)) return 'tax';
  return 'business';
}

/** The opinion step of a question: { mode, depth } — 'data' when the question asks for data only. */
export function adviceOf(question) {
  const s = String(question || '');
  if (!ADVICE.test(s)) return { mode: 'data', depth: null };
  const explain = EXPLAIN_ONLY.test(s) && !ASSESS.test(s);
  const depth = explain ? 'explain' : 'assess';
  // an explanation needs no data; every other opinion stands on the data first (the member's own calcs)
  const mode = explain ? 'advice' : 'both';
  return { mode, depth };
}

/**
 * @param {string} question
 * @param {{ area?: string|null, attachment?: boolean, lastRole?: string|null, contextKind?: string|null }} o
 *   area = the menu area the question was asked in (STOCK … LEGAL, GM) or null; attachment = a file is attached (a כרטסת);
 *   lastRole = the member that answered the chat's previous question; contextKind = the chat's object: a STAFFING_PLAN chat is the
 *   payroll accountant's (the plan's rules are in the manpower part), an ORDER_LIST chat the analyst's (stock), whatever the words.
 * @returns {{ role, mode, depth, speciality, adviser, teams, by } | null}  null = no rule applies (ask the model);
 *   adviser = the member whose assessment goes on the data (the CPA for the analyst's books / tax questions), else null
 */
export function routeByRules(question, { area = null, attachment = false, lastRole = null, contextKind = null } = {}) {
  const s = String(question || '').trim();
  if (!s) return null;
  const adv = adviceOf(s);
  const done = (role, by, extra = {}) => ({ role, mode: ROLE_HAS_ADVICE.has(role) ? adv.mode : 'data', depth: ROLE_HAS_ADVICE.has(role) && adv.mode !== 'data' ? adv.depth : null, speciality: role === 'lawyer' ? speciality(s) : null, adviser: null, teams: [TEAM_OF[role]], by, ...extra });
  // (1) an address
  for (const [role, re] of ADDRESS) if (re.test(s)) return done(role, 'address');
  // (2) the chat's object, then the domain words
  if (attachment) return done('bookkeeper', 'attachment');
  if (contextKind === 'STAFFING_PLAN') return done('payroll', 'context');
  if (contextKind === 'ORDER_LIST') return done('analyst', 'context');
  const hits = { legal: LEGAL.test(s), books: BOOKS.test(s), bank: BANK.test(s), payments: PAYMENTS.test(s), manpower: MANPOWER.test(s), performance: PERFORMANCE.test(s), stock: STOCK.test(s) };
  // writing a legal document (a response, a motion, a letter to the other side) is the legal writer's, before the lawyer
  if (isDraftRequest(s)) return done('drafter', 'rules');
  if (hits.legal) return done('lawyer', 'rules');
  const analysis = hits.performance || hits.stock || ANALYTICS.test(s);
  const booksSide = hits.books || hits.bank;
  if (hits.payments || (booksSide && (!analysis || BOOKS_ONLY.test(s)))) {
    // a professional question about the books, tax or the company → the CPA; the data itself → the bookkeeper
    if (adv.mode !== 'data' && !hits.payments) return done('cpa', 'rules');
    return done('bookkeeper', 'rules');
  }
  // sales, performance, stock and purchasing — with or without manpower or books words next to them — are the analyst's
  // (2026-12-04); a judgement about the books or tax on top of the analysis is written by the CPA on the analyst's data
  if (analysis) return done('analyst', 'rules', { adviser: adv.mode !== 'data' && (booksSide || TAX.test(s)) ? 'cpa' : null });
  if (hits.manpower) return done('payroll', 'rules');
  // (3) no domain word: the chat goes on with the member that answered its last question ("ובאוקטובר", "אפשר את הצילום")
  if (lastRole && ROLE_IDS.includes(lastRole)) return done(lastRole, 'follow-up');
  if (area && AREA_DEFAULT[area]) return done(AREA_DEFAULT[area], 'area');
  return null;
}

const ROLE_HAS_ADVICE = new Set(['analyst', 'cpa', 'payroll', 'lawyer']);
const TEAM_OF = { gm: 'management', analyst: 'analytics', bookkeeper: 'accounting', cpa: 'accounting', payroll: 'accounting', lawyer: 'legal', drafter: 'legal' };

/** A model's answer (runner/team/router.js) made safe: unknown values fall back. */
export function normalizeRoute(x, question = '') {
  if (!x || typeof x !== 'object') return null;
  const role = ROLE_IDS.includes(x.role) ? x.role : 'gm';
  const adv = adviceOf(question);
  const mode = ROLE_HAS_ADVICE.has(role) && ['data', 'advice', 'both'].includes(x.mode) ? x.mode : ROLE_HAS_ADVICE.has(role) ? adv.mode : 'data';
  const depth = mode === 'data' ? null : ['explain', 'assess'].includes(x.depth) ? x.depth : adv.depth || 'assess';
  const spec = role === 'lawyer' ? (['criminal', 'business', 'tax'].includes(x.speciality) ? x.speciality : speciality(question)) : null;
  const adviser = role === 'analyst' && mode !== 'data' && x.adviser === 'cpa' ? 'cpa' : null;
  return { role, mode, depth, speciality: spec, adviser, teams: [TEAM_OF[role]], by: 'model' };
}

export const TEAM_OF_ROLE = TEAM_OF;
