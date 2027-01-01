// The fast path for the recurring reports (owner 2027-01-01: "implement the fast path for the recurring reports too"; the review of
// 2026-12-31: since the CEO flow a request takes p50 47 s / p90 114 s and ~$1 — the CEO's triage on Fable and the Writer on Fable are
// most of it). A question that matches one of the FAST types by its words ALONE — a recurring report the request map already knows,
// with its period said in the question or fixed by the type — skips the CEO's triage: the type's member gets the question as its task
// at once, and the answer is written on the fast Writer model (JOYA_FAST_WRITER_MODEL, sonnet). Pure; the runner (runner.js) uses it.
//
// The fast path is NOT taken when the question depends on the chat: a reply to the CEO's clarification, a complaint or a follow-up
// ("שוב", "לא ענית", "תוסיף", "בלי", "אותו דבר", "גם"), a question with a file attached, a direct dialogue with the legal writer, or a
// question that names no period where the type has no fixed default — those keep the CEO (it asks or assumes, and shows the chips).
import { REQUEST_TYPES } from './requestMap.js';

const HE_MONTHS = 'ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר';
const EN_MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec';
/** Does the question fix its own period? (a month name, a date, a year, "last month", "this week", "yesterday", "today", a quarter) */
export const PERIOD = new RegExp(`(^|[\\s,(\\-–])[במל]?(${HE_MONTHS})(?![א-ת])|\\b(${EN_MONTHS})\\b|\\b20\\d\\d\\b|\\b\\d{1,2}[./]\\d{1,2}([./]\\d{2,4})?\\b|חודש שעבר|החודש הקודם|החודש(?![א-ת])|השבוע|שבוע שעבר|אתמול|היום(?![א-ת])|השנה(?![א-ת])|שנה שעברה|רבעון|מתחילת השנה|last month|this month|last week|this week|yesterday|today|this year|last year|year to date|ytd|q[1-4]\\b`, 'i');
/** Words that make the question depend on the chat before it: a complaint, a follow-up, a correction. */
export const FOLLOW_UP = /(^|\s)(שוב|גם|בלי|תוסיף|תוסיפי|הוסף|תוריד|תסיר|אותו דבר|אותה טבלה|כמו קודם|כמו מקודם|עכשיו|הפעם|ולא|לא ענית|לא עני|חסר|חסרים|חסרות|טעות|לא נכון|למה|תקן|תתקן|ביקשתי|אמרתי|הקודמ|הקודם|הקודמת|again|also|without|add|remove|same|previous|missing|wrong|why|you did not|fix)(?![א-ת])/i;
/** A question that starts with "ו" + a word ("ובאוקטובר", "ומה עם"): a follow-up. */
const AND_START = /^\s*ו(ב|ל|מ|מה|איך|כמה|גם|את)/;

/**
 * The recurring report types that take the fast path. `re` = the words that name the type (Hebrew and English); `period`:
 * 'said' = the question must name its period; 'fixed' = the type has a fixed default (the member's rules know it) and the
 * question may leave it out; `defaultHe` / `defaultEn` = that default in words (shown as an assumption chip).
 */
export const FAST_TYPES = [
  { id: 'bank-recon', re: /דו"?ח התאמ(ת|ות) בנק|התאמת בנק(ים)?|bank reconciliation/i, period: 'said' },
  { id: 'vat-statement', re: /דו"?ח מע"?מ(?! (עסקאות|תשומות|הכנסות))|מע"?מ לתשלום|vat statement|vat report/i, period: 'said' },
  { id: 'vat-report', re: /הכנסות למע"?מ|מע"?מ עסקאות|income for vat|output vat/i, period: 'said' },
  { id: 'vat-input', re: /מע"?מ תשומות|תשומות(?! ו)|input vat/i, period: 'said' },
  { id: 'payslips', re: /גיליון התלושים|קובץ (ה)?(מיכפל|שקלולית)|ייצוא למיכפל|קוב(ץ|צי) (ה)?שכר|payslip (excel|sheet)|payroll file/i, period: 'fixed', defaultHe: 'החודש שעבר (חודש השכר האחרון)', defaultEn: 'last month (the last payroll month)' },
  { id: 'staff-changes', re: /מי עזב ומי (חדש|הצטרף)|מי (חדש|הצטרף) ומי עזב|שינויי כוח אדם|עובדים (חדשים|שעזבו) ו|who left and who/i, period: 'fixed', defaultHe: 'החודש המלא האחרון', defaultEn: 'the last full month' },
  { id: 'daily-dashboard', re: /דשבורד יומי|daily dashboard/i, period: 'fixed', defaultHe: 'היום (או היום הסגור האחרון)', defaultEn: 'today (or the last closed day)' },
  { id: 'weekly-perf', re: /דו"?ח ביצועים שבועי|ממוצע ההכנסה היומי החודש מול|weekly performance/i, period: 'fixed', defaultHe: 'החודש מול אותו חודש אשתקד', defaultEn: 'this month vs the same month last year' },
  { id: 'card-week', re: /צפי (ה)?הכנסות (השבוע )?מכרטיסי אשראי|כמה כסף אשראי צפוי|card income (this )?week|expected card income/i, period: 'fixed', defaultHe: 'השבוע', defaultEn: 'this week' },
  { id: 'pay-methods', re: /לפי אמצעי תשלום|לפי סוג (כרטיס|תשלום)|דו"?ח תשלומים|by payment (method|type)|payments report/i, period: 'said' },
  { id: 'missing-invoices', re: /חשבוניות (ש)?(עדיין )?לא (נרשמו|נקלטו|הוזנו)|חשבוניות חסרות בספרים|invoices not (booked|entered|recorded)/i, period: 'said' },
  { id: 'invoice-duplicates', re: /חשבוניות (ש)?הוזנו (פעמיים|כפול)|חשבוניות כפולות|duplicate invoices|invoices entered twice/i, period: 'said' },
  { id: 'cheque-worklist', re: /רשימת העבודה של מנהלת החשבונות|שיקים שירדו בבנק ולא נרשמו|cheques? (not )?in the books|bookkeeper'?s work ?list/i, period: 'fixed', defaultHe: 'כל השיקים הפתוחים', defaultEn: 'every open cheque' },
  { id: 'employees', re: /רשימת (ה)?עובדים|employee list|list of (the )?(active )?employees/i, period: 'fixed', defaultHe: 'החודש', defaultEn: 'this month' },
  { id: 'sales-period', re: /(מחזור(ים|י)?|הכנסות|מכירות) (של )?(כל )?(ה)?(מסעד(ה|ות)|סניפ(ים)?|סניף)|revenue of (each|every|all) (branch|restaurant)/i, period: 'said' },
  { id: 'pnl', re: /רווח והפסד|דו"?ח רו"?ה|profit and loss|p&l/i, period: 'said' },
  { id: 'aging', re: /גיל (ה)?חוב|יתרות (ספקים|לקוחות)|aging report|aged (payables|receivables)/i, period: 'fixed', defaultHe: 'להיום', defaultEn: 'as of today' },
];
const TYPE = new Map(REQUEST_TYPES.map((t) => [t.id, t]));

/**
 * @param {string} question
 * @param {object} o
 * @param {Array} [o.history]     the chat history (the last item's role 'ceo' = a clarification is being answered)
 * @param {boolean} [o.attachment]
 * @param {boolean} [o.direct]
 * @param {(member: string) => boolean} [o.allowed]  may this user ask the type's member?
 * @param {'he'|'en'} [o.lang]
 * @returns {{ type: string, member: string, task: string, typeHint: { he, how }, tool: string|null, assumed: Array|null } | null}
 */
export function fastPath(question, { history = [], attachment = false, direct = false, allowed = () => true, lang = 'he' } = {}) {
  const q = String(question || '').replace(/\s+/g, ' ').trim();
  if (!q || q.length > 240 || attachment || direct) return null;
  const last = history.length ? history[history.length - 1] : null;
  if (FOLLOW_UP.test(q) || AND_START.test(q)) return null;
  const said = PERIOD.test(q);
  // the user answers the CEO's question ("which month?" → "נובמבר"): the CEO reads the reply — unless the reply is itself a complete
  // question that names a known report and its period (live check 2027-01-01, #615: a new subject right after a clarification)
  if (last?.role === 'ceo' && !said) return null;
  for (const f of FAST_TYPES) {
    if (!f.re.test(q)) continue;
    const t = TYPE.get(f.id);
    if (!t || !allowed(t.member)) return null;
    if (!said && f.period === 'said') return null; // no period and no fixed default: the CEO asks or assumes
    const assumed = !said && f.period === 'fixed' ? [{ what: 'period', value: lang === 'en' ? f.defaultEn : f.defaultHe, alternatives: [] }] : null;
    return { type: t.id, member: t.member, task: q, typeHint: { he: t.he, how: t.how }, tool: t.tool || null, assumed };
  }
  return null;
}
