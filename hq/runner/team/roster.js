// The AI team (owner 2026-12-03: "extend the team: a GM, an accounting team — CPA, accountant, payroll accountant — and a
// legal team"). Every member = a ROLE here: the prompt parts it gets (./parts), the calc groups its planner sees
// (lib/calcGroups.js), who may ask it, its badge in the chat, and — for the experts — the knowledge file and the closing
// line of its opinion (./advisor.js). The GM gets everything (= the one analyst of before): the home of cross-team and
// unclear questions. lib/teamRouter.js (pure rules) and ./router.js (Haiku) choose the member for a question.
import { createHash } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SHARED, PLAN_HEAD, PLAN_GENERAL, PLAN_TAIL, WRITE_HEAD, WRITE_TAIL } from './shared.js';
import * as finance from './parts/finance.js';
import * as bank from './parts/bank.js';
import * as manpower from './parts/manpower.js';
import * as performance from './parts/performance.js';
import * as legal from './parts/legal.js';
import * as payments from './parts/payments.js';
import * as analytics from './parts/analytics.js';
import * as drafting from './parts/drafting.js';
import { calcsOfGroups } from '../../lib/calcGroups.js';
import { MEMBERS, memberAllowed } from '../../lib/teamMap.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const PARTS = { finance, bank, manpower, performance, legal, payments, analytics, drafting };
// the order the parts take in a prompt (the GM's = all of them)
const PART_ORDER = ['performance', 'bank', 'manpower', 'finance', 'payments', 'legal'];

export const SPECIALITIES = ['criminal', 'business', 'tax'];

/**
 * access: 'any' = every user; 'payroll' = payroll access (admin, restMngr on their branches); 'accounting' = the
 * accounting area's users (admin and the accountant); 'admin' = the chain admin only.
 * groups: the calc groups the planner sees (null = every calc the user may run). advice: the member can give an opinion.
 * The public facts (badge, team, groups, access, advice) live in lib/teamMap.js — the same file writes the team's answer about
 * itself (owner 2026-12-04: a transparent team) — and are spread in here; this file adds the prompt parts and the knowledge.
 */
export const ROLES = {
  gm: { ...MEMBERS.gm, parts: PART_ORDER },
  // the analyst (2026-12-04): its own part first, then the register, the bank and the shifts; the books only through the seven
  // analysis calcs named in MEMBERS.analyst.calcs (the rules for them are in the analytics part, not the finance part)
  analyst: {
    ...MEMBERS.analyst,
    parts: ['analytics', 'performance', 'bank', 'manpower'],
    knowledge: 'analyst.md',
    title: { he: 'ניתוח האנליסט/ית', en: "The analyst's assessment" },
    closing: { he: 'ניתוח על בסיס הנתונים במערכת; מספרי ייחוס ענפיים הם כלליים — יעדים נקבעים מול רו"ח המשרד.', en: "An analysis from the system's data; sector reference numbers are general — targets are set with the firm's CPA." },
  },
  bookkeeper: { ...MEMBERS.bookkeeper, parts: ['finance', 'bank', 'payments'] },
  cpa: {
    ...MEMBERS.cpa,
    parts: ['finance', 'bank'],
    knowledge: 'cpa.md',
    title: { he: 'הערכת רו"ח', en: "The CPA's assessment" },
    closing: { he: 'הערכה כללית על בסיס הנתונים במערכת — אינה תחליף לייעוץ של רו"ח המשרד.', en: "A general assessment from the system's data — not a substitute for the firm's CPA." },
  },
  payroll: {
    ...MEMBERS.payroll,
    // + performance: the busiest shifts, sales per labor hour, the waiters' performance belong to manpower planning too
    parts: ['manpower', 'performance'],
    knowledge: 'payroll.md',
    title: { he: 'הערכת חשב/ת השכר', en: "The payroll accountant's assessment" },
    closing: { he: 'הערכה כללית לפי דיני העבודה בישראל — אינה תחליף לייעוץ של חשב/ת השכר או עו"ד לדיני עבודה.', en: 'A general assessment under Israeli labor law — not a substitute for the payroll accountant or a labor lawyer.' },
  },
  lawyer: {
    ...MEMBERS.lawyer,
    parts: ['legal'],
    knowledge: (speciality) => `lawyer-${SPECIALITIES.includes(speciality) ? speciality : 'business'}.md`,
    title: { he: 'הערכה משפטית כללית', en: 'General legal assessment' },
    closing: { he: 'הערכה משפטית כללית, לא חוות דעת — אינה תחליף לעו"ד המשפחה. עובדות התיק מהמסמכים בארכיון בלבד.', en: "A general legal assessment, not a legal opinion — not a substitute for the family's lawyer. The case facts come only from the papers in the archive." },
  },
  // the legal writer (2026-12-05): its planner fetches the case facts (the drafting rules first, then the legal calcs' details); the
  // document itself is written by runner/team/drafter.js on the draft model after the compute (no assessment step)
  drafter: {
    ...MEMBERS.drafter,
    parts: ['drafting', 'legal'],
    title: { he: 'טיוטת המסמך', en: 'The draft' },
  },
};

export const roleOf = (id) => ROLES[id] || ROLES.gm;

/** May this user ask this member? (the runner falls back to the GM when not) */
export const roleAllowed = (roleId, access = {}) => memberAllowed(roleOf(roleId).id, access);

const cache = new Map();
/** The PLAN and WRITE prompts of a member (built once), and their version = hash of the pair. */
export function promptsFor(roleId) {
  const r = roleOf(roleId);
  if (cache.has(r.id)) return cache.get(r.id);
  // the member's own order: its main part first (the bookkeeper: the books before the bank — the eval of 2026-12-03 lost the filter
  // params of two recon questions with the bank part first)
  const parts = r.parts.filter((p) => PARTS[p]).map((p) => PARTS[p]);
  const block = (list) => list.filter(Boolean).join('\n');
  const who = `You are the team's ${r.badge.en} ("${r.badge.he}"; role id ${r.id}).`;
  const plan = `${SHARED}\n${who}\n${PLAN_HEAD}\n${block([PLAN_GENERAL, ...parts.map((p) => p.plan), PLAN_TAIL])}`;
  const write = `${SHARED}\n${who}\n${WRITE_HEAD}\n${block([...parts.map((p) => p.write), WRITE_TAIL])}`;
  const version = `joya-hq-1+${createHash('sha256').update(plan).update(write).digest('hex').slice(0, 8)}`;
  const out = { role: r.id, plan, write, version };
  cache.set(r.id, out);
  return out;
}

/** The calcs of the context this member's planner may see: its groups (+ general), plus the calcs named one by one (`calcs`). */
export function calcsFor(roleId, calculations) {
  const r = roleOf(roleId);
  const mine = calcsOfGroups(calculations, r.groups);
  if (!r.calcs?.length || !r.groups) return mine;
  const have = new Set(mine.map((c) => c.name));
  return [...mine, ...(calculations || []).filter((c) => r.calcs.includes(c.name) && !have.has(c.name))];
}

/** The expert's knowledge file text ('' when the member has none or the file is missing). */
export function knowledgeFor(roleId, speciality = null) {
  const r = roleOf(roleId);
  if (!r.knowledge) return '';
  const file = typeof r.knowledge === 'function' ? r.knowledge(speciality) : r.knowledge;
  const p = path.join(here, 'knowledge', file);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}

/** The badge shown under the answer: the member, and for a lawyer the speciality. */
export function badgeOf(roleId, speciality = null, lang = 'he') {
  const r = roleOf(roleId);
  const l = lang === 'en' ? 'en' : 'he';
  const spec = r.specialityBadge?.[speciality]?.[l];
  return spec ? `${r.badge[l]} (${spec})` : r.badge[l];
}
