// The chat field's history and grey completion (owner 2026-12-03: "remove the suggestions and the history-based list under
// the text field; a grey suggestion instead: the user scrolls the past prompts with the up / down arrows; while typing, the
// history is searched and the match is shown as grey text — Tab turns it into the real prompt; separated by section:
// accounting, manpower…"). Pure helpers, shared by the browser (client/HistoryField.js) and the tests
// (test/test_prompt_history.mjs). The history itself is the user's own past questions of ONE chat (context kind + id =
// the section), newest first — GET /api/joya/ai/history (src/services/ai.js questionHistory).

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const lower = (s) => norm(s).toLowerCase();
// words of 2+ letters (Hebrew has no case; the prefixes ה/ו/ב/ל still match as part of a word)
const words = (s) => lower(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);

/** One list, newest first, no repeats: the live chat's questions (newest first) before the server's history. */
export function mergeHistory(live, server) {
  const out = [];
  const seen = new Set();
  for (const s of [...(live || []), ...(server || [])]) {
    const t = norm(s);
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

/**
 * The grey completion of what is typed: first a past question that STARTS with the typed text (newest first) — shown in
 * place, after the typed text (`rest`); else a question that holds every typed word (`kind` "match", shown as a hint line).
 * `extra` = the section's fixed questions, searched after the history. Nothing for an empty field, nothing equal to the text.
 * @returns {{ kind: 'prefix', full: string, rest: string } | { kind: 'match', full: string } | null}
 */
export function completionOf(text, history, extra = []) {
  const raw = String(text ?? '');
  const typed = raw.replace(/^\s+/, '');
  if (!typed.trim()) return null;
  const lead = raw.length - typed.length;
  const lo = typed.toLowerCase();
  const pool = [...(history || []), ...(extra || [])].map(norm).filter(Boolean);
  for (const c of pool) {
    const cl = c.toLowerCase();
    if (cl.length > lo.length && cl.startsWith(lo)) return { kind: 'prefix', full: raw.slice(0, lead) + c, rest: c.slice(typed.length) };
  }
  const ws = words(typed);
  if (!ws.length) return null;
  for (const c of pool) {
    const cw = words(c);
    if (c.toLowerCase() !== lo && ws.every((w) => cw.some((x) => x.includes(w)))) return { kind: 'match', full: c };
  }
  return null;
}

/**
 * The next place in the history when the user presses up (dir 1 = older) or down (dir -1 = newer). index -1 = the user's
 * own draft; the ends stop (no wrap). @returns {number}
 */
export function stepHistory(history, index, dir) {
  const n = (history || []).length;
  if (!n) return -1;
  const next = index + dir;
  if (next < -1) return -1;
  if (next >= n) return n - 1;
  return next;
}

/** The caret is on the first line of the text (then ↑ means history, not "move up a line"). */
export const caretOnFirstLine = (text, pos) => !String(text ?? '').slice(0, Math.max(0, pos)).includes('\n');
/** The caret is on the last line of the text (then ↓ means history). */
export const caretOnLastLine = (text, pos) => !String(text ?? '').slice(Math.max(0, pos)).includes('\n');
