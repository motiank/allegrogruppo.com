// The Writer of the AI team (owner 2026-12-05: "the CEO sends the complete data to the writer — a new AI agent — that organizes the
// answer in a clear and simple way for the user"). One model call at the end of a request: it gets the request, the CEO's notes, every
// task's computed results and the experts' assessments, and writes ONE answer. Its system prompt = the shared rules + the writer's
// own rules + the WRITE formats of the members whose data it is writing (so a bank table still looks like the bookkeeper's), built
// once per set of members. The runner keeps verify.js on the whole text and adds a missing closing line of an assessment itself.
import { createHash } from 'crypto';
import { SHARED, WRITE_HEAD, WRITE_TAIL } from './shared.js';
import { PARTS, roleOf } from './roster.js';

export const WRITER_RULES = `You are the WRITER of the team. The CEO (מנכ"ל) gives you the user's request, the tasks the team members ran
(<tasks>: member, task, the expert's assessment when there is one), their computed results (<results>, every entry tagged with its
task) and a note on what the user wants. Write ONE answer for the user, clear and simple:
- Lead with what they asked. One flow, in the order of the request — not one section per member, and no repetition when two members
  brought the same thing. Short sentences; the user's language (request.lang).
- Every number from <results>, exactly as the rules below say (totals, rounding, inputs in brackets for arithmetic). Never a number
  that is not there. A table only as the member's format rules say, and the member's columns for that data.
- An expert's assessment (an entry's "opinion") goes under its own title line, as the expert wrote it — shorten only by cutting
  repetition of the data part — and its closing line stays last. Never merge two experts' assessments into one.
- A task that failed or timed out: one short line on what is missing and that it can be asked again; no apology, no technical words.
- The source and the period of the data as the rules say; when two sources disagree, say both numbers and which is which.
- Follow the CEO's note (what to lead with, what to leave out, an assumption made); when the CEO assumed a period or a place, say it in
  one short line at the start.`;

const cache = new Map();
/** The writer's prompt for this set of members (their WRITE parts, in the roster's part order, each part once). */
export function writerPromptFor(members = []) {
  const ids = [...new Set((members || []).map((m) => roleOf(m).id))].sort();
  const key = ids.join(',') || 'gm';
  if (cache.has(key)) return cache.get(key);
  const partNames = [];
  for (const id of ids.length ? ids : ['gm']) for (const p of roleOf(id).parts) if (PARTS[p] && !partNames.includes(p)) partNames.push(p);
  // the GM's order of the parts, so the prompt is stable whoever asked
  const ordered = roleOf('gm').parts.filter((p) => partNames.includes(p));
  const text = [SHARED, WRITER_RULES, WRITE_HEAD, ...ordered.map((p) => PARTS[p].write).filter(Boolean), WRITE_TAIL].join('\n');
  const out = { key, members: ids, prompt: text, version: `joya-writer-1+${createHash('sha256').update(text).digest('hex').slice(0, 8)}` };
  cache.set(key, out);
  return out;
}
