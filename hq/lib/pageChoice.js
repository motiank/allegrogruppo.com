// Questions that have a page of their own (owner 2026-11-28: "when the nature of the request is שקלפ or bank moves, show it
// in the designated page — by providing the link — and another link 'show it here in the chat'; the immediate answer is
// the two links"). Pure: no DB, no AI. The server (src/services/ai.js ask) answers such a question AT ONCE with
// meta.choice = { kind, path }; the chat shows the two links; "show it here" sends the same question again with
// inChat: true, which skips this and runs the normal answer. Used by the server and the tests.

const CHEQUE_WORD = /שיקים|שקים|צ['׳’]?קים|שיק(?![א-ת])|צ['׳’]?ק(?![א-ת])|cheques?|checks?/i;
const DUE_WORD = /לפ[יר]?רעון|לפירעון|עתידי|דחוי|\bdue\b|payable|upcoming|future|post-?dated|forward/i;
const SHAKLAP = /שקל["”״'׳’]?פ(?![א-ת])|שק["”״'׳’]?לפ(?![א-ת])/; // שקלפ, שקל"פ, שק"לפ (no \b: Hebrew letters are not "word" letters for the regex)
const CHEQUES_EN = /future cheques?|cheques? (due|payable)|upcoming (cheques?|checks?)|post-?dated (cheques?|checks?)/i;

const BANK_MOVES = /תנועות\s+(ב|ה|של ה)?(בנק|חשבון|עו["”״'׳’]?ש)|תנועות\s+ב?חשבון|דף\s+(ה)?(בנק|חשבון)|bank\s+(moves?|movements?|transactions?|lines?|statement)|account\s+(moves?|movements?|transactions?)|תנועות בחשבון הבנק/i;
// not these: a reconciliation request has its own tool, "here"/"in the chat" is the user's own choice
const NOT_HERE = /בצ['׳’]?א?ט|in (the )?chat|\bhere\b|(^|[^א-ת])כאן(?![א-ת])/i;
const RECON = /התאמת\s+בנק|התאמות\s+בנק|reconcil/i;

const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const pad = (n) => String(n).padStart(2, '0');
const ym = (y, m0) => `${y + Math.floor(m0 / 12)}-${pad((((m0 % 12) + 12) % 12) + 1)}`;

/** The month the question names ("דצמבר", "next month", "החודש שעבר"), as YYYY-MM, or null = not said. */
export function monthOf(question, today) {
  const s = String(question || '');
  const [y, m] = String(today || '').split('-').map(Number);
  if (!y || !m) return null;
  const m0 = m - 1;
  if (/החודש הבא|חודש הבא|next month/i.test(s)) return ym(y, m0 + 1);
  if (/החודש שעבר|חודש שעבר|החודש הקודם|last month|previous month/i.test(s)) return ym(y, m0 - 1);
  if (/החודש(?![א-ת])|this month/i.test(s)) return ym(y, m0);
  const he = HE_MONTHS.findIndex((n) => new RegExp(`(^|[\\s,])ב?${n}(?![א-ת])`).test(s));
  const en = EN_MONTHS.findIndex((n) => new RegExp(`\\b${n}\\b`, 'i').test(s));
  const idx = he >= 0 ? he : en;
  if (idx < 0) return null;
  const year = (s.match(/\b(20\d\d)\b/) || [])[1];
  if (year) return `${year}-${pad(idx + 1)}`;
  // no year: the cheques are ahead, the bank moves are behind — the caller does not know which, so the nearest: this
  // year, unless that month is more than 6 months behind (then next year)
  return idx + 1 < m - 6 ? ym(y + 1, idx) : ym(y, idx);
}

const monthRange = (month) => {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
};

/**
 * The page a question belongs to, or null.
 * @param {string} question
 * @param {{ companyKey?: string|null, today?: string }} o   today = YYYY-MM-DD (Israel)
 * @returns {{ kind: 'cheques'|'bankLines', path: string, month?: string } | null}
 */
export function pageChoice(question, { companyKey = null, today = null } = {}) {
  const s = String(question || '').trim();
  if (!s || NOT_HERE.test(s) || RECON.test(s)) return null;
  const month = monthOf(s, today);
  const co = companyKey ? `company=${encodeURIComponent(companyKey)}` : '';
  if (SHAKLAP.test(s) || CHEQUES_EN.test(s) || (CHEQUE_WORD.test(s) && DUE_WORD.test(s))) {
    const qsP = [co, month ? `month=${month}` : ''].filter(Boolean).join('&');
    return { kind: 'cheques', path: `/cheques${qsP ? `?${qsP}` : ''}`, ...(month ? { month } : {}) };
  }
  if (BANK_MOVES.test(s)) {
    const r = month ? monthRange(month) : null;
    const qsP = [co, r ? `from=${r.from}&to=${r.to}` : ''].filter(Boolean).join('&');
    return { kind: 'bankLines', path: `/bank/lines${qsP ? `?${qsP}` : ''}`, ...(month ? { month } : {}) };
  }
  return null;
}
