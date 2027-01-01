// One request, start to finish (owner 2026-12-05, the CEO flow): context → the CEO's triage (model: clarify, or a task per team
// member) → the tasks in parallel, each = the member's plan (model) → compute (joya-hq) → the expert's assessment (model) when
// asked, under a 60-second limit → the CEO's merge (model: drop duplicates, one more round at most) → the Writer (model) → check the
// numbers → answer (joya-hq). Separate from index.js so tests can drive it with a fake model and a fake hub; without a team the
// given planner and writer do everything (one task, by the word rules).
import { unverifiedNumbers } from './verify.js';
import { fillTotals, floorMoney } from '../lib/answerTables.js';
import { routeByRules, normalizeRoute } from '../lib/teamRouter.js';
import { roleAllowed, calcsFor, badgeOf, roleOf } from './team/roster.js';
import { advicePrompt, formatOpinion } from './team/advisor.js';
import { routerPrompt } from './team/router.js';
import { ceoPrompt, normalizeTriage, taskFromRoute, mergePrompt, normalizeMerge, completionPrompt, MAX_ROUNDS, TASK_TIMEOUT_MS } from './team/ceo.js';
import { haltedError } from './model.js';
import { REQUEST_TYPES, toolLabel } from '../lib/requestMap.js';
import { draftPrompt, normalizeDraft, documentTurns, DRAFT_TIMEOUT_MS } from './team/drafter.js';
import { fastPath } from '../lib/fastPath.js';
import { memberAllowed } from '../lib/teamMap.js';

const GM_ROUTE = { role: 'gm', mode: 'data', depth: null, speciality: null, adviser: null, teams: ['management'], by: 'default' };

const MAX_RESULT_CHARS = 60_000;

// keep = rows per list when the result is big (60); a file answer that is not shown in the chat keeps only 10. hasFile: a file with
// every row exists — else the cut rows are named as NOT given anywhere, so the Writer asks for the file instead of saying "in the file"
// (owner 2026-12-26: partial answers sent the user into a loop)
function trimResults(results, keep = 60, hasFile = true) {
  return results.map((r) => {
    // a calc that failed has no result (only `error`): nothing to trim — JSON.stringify(undefined) is undefined and
    // JSON.parse of that threw "Unexpected token u" and hid the calc's own error (owner 2026-12-04)
    if (r.result === undefined) return r;
    const s = JSON.stringify(r.result ?? null);
    if (s.length <= MAX_RESULT_CHARS && keep >= 60) return r;
    return { ...r, result: JSON.parse(JSON.stringify(r.result, (k, v) => (Array.isArray(v) && v.length > keep ? [...v.slice(0, keep), hasFile ? `… ${v.length - keep} more rows (all of them are in the file)` : `… ${v.length - keep} more rows NOT shown anywhere yet — ask for the file to give the user all of them`] : v))) };
  });
}

export function parseJsonObject(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('the model gave no JSON object');
  return JSON.parse(s.slice(a, b + 1));
}

/**
 * The team rules the chain admin approved in the chat — instructions, so they go in their own block and not inside
 * <context> (which is data only). Empty when there are none.
 */
export function rulesBlock(ctx) {
  const rules = Array.isArray(ctx.teamRules) ? ctx.teamRules : [];
  if (!rules.length) return [];
  return ['<team_rules>', ...rules.map((r) => `${r.id}. [${r.area || 'ALL'}] ${r.text}`), '</team_rules>'];
}

// The earlier questions of the same chat, oldest first. withAnswers: the writer also gets their (cut) answers and who answered.
// last: only the newest N (the planners read 3; the Writer reads the whole history the hub gives — owner 2026-12-26).
export function historyBlock(ctx, { withAnswers = false, last = null } = {}) {
  const all = Array.isArray(ctx.history) ? ctx.history : [];
  // the planners read the newest `last` — plus the answer a reply continues (repliedTo), wherever it stands
  const tail = last && all.length > last ? all.slice(-last) : all;
  const list = last && all.length > last ? [...all.filter((h) => h.repliedTo && !tail.includes(h)), ...tail] : tail;
  if (!list.length) return [];
  const items = list.map((h, i) => ({ question: h.question, askedAt: h.askedAt, calcs: h.calcs || [], ...(h.repliedTo ? { repliedTo: true } : {}), ...(withAnswers ? { answer: h.answer || '', ...(h.role ? { answeredBy: h.role } : {}), ...(h.assumed ? { assumed: h.assumed } : {}), ...(h.feedback ? { userFeedback: h.feedback } : {}), ...(Array.isArray(h.results) ? { storedResults: `see <history_results> item ${i + 1}` } : {}) } : {}) }));
  return ['<history>', JSON.stringify(items), '</history>'];
}

/**
 * The chat's memory of results (owner 2026-12-31): the STORED computed results of the latest earlier answers (the hub gives them on the
 * history items as `results`), tagged with the question they answered — data the Writer may reuse, and known numbers for the check.
 */
export function historyResults(ctx) {
  const all = Array.isArray(ctx.history) ? ctx.history : [];
  return all.map((h, i) => (Array.isArray(h.results) ? { item: i + 1, question: h.question, askedAt: h.askedAt, results: h.results } : null)).filter(Boolean);
}
export function historyResultsBlock(ctx) {
  const list = historyResults(ctx);
  if (!list.length) return [];
  return ['<history_results>', JSON.stringify(list), '</history_results>'];
}

/**
 * The context as JSON. In a live session (`sent` = what this conversation was given before, part by part) a part that
 * did not change is left out and named in "sameAsBefore": the model has it from an earlier message.
 */
function contextJson(data, sent) {
  if (!sent) return JSON.stringify(data);
  const out = {};
  const same = [];
  for (const [k, v] of Object.entries(data)) {
    const j = JSON.stringify(v ?? null);
    if (k !== 'request' && sent[k] === j) same.push(k);
    else {
      out[k] = v;
      sent[k] = j;
    }
  }
  if (same.length) out.sameAsBefore = same;
  return JSON.stringify(out);
}

/**
 * The picker choice as one plain sentence for the model (owner 2026-11-23: "tell Claude that the prompt refers to this
 * restaurant or company unless it is specified differently"): the restaurant or company the question was asked with,
 * by name, and the rule. Given to the planner and the writer as their own <scope> block, every turn.
 */
export function scopeLine(ctx) {
  const scope = ctx?.request?.scope;
  const names = (ids) => (ids || []).map((id) => ctx.locations?.find((l) => String(l.id) === String(id))?.name || String(id));
  if (scope?.kind === 'LOCATION') {
    const name = scope.location || names(scope.locationIds)[0];
    return `The user asked this with the restaurant "${name}"${scope.company ? ` (company "${scope.company}")` : ''} chosen in the picker. The question is about THIS restaurant (locationIds ${JSON.stringify(scope.locationIds || [])}) unless the question itself names another restaurant, a company or all branches.`;
  }
  if (scope?.kind === 'COMPANY') {
    return `The user asked this with the company "${scope.company || scope.companyKey || ''}" chosen in the picker. The question is about THIS company — its books, and all its restaurants together (locationIds ${JSON.stringify(scope.locationIds || [])}: ${names(scope.locationIds).join(', ')}) — unless the question itself names another company, a single restaurant or all branches.`;
  }
  return "No restaurant or company is chosen in the picker: the question is about all the user's restaurants unless it names one.";
}
const scopeBlock = (ctx) => ['<scope>', scopeLine(ctx), '</scope>'];

const PREVIOUS_ANSWER_CHARS = 1500;
const cut = (t) => (t.length > PREVIOUS_ANSWER_CHARS ? `${t.slice(0, PREVIOUS_ANSWER_CHARS)} …` : t);

// live: { sent, first, previousAnswer } — a live session: only the changed context; the history only in its first message
export function planPrompt(ctx, live = null) {
  const { teamRules, history, chat, task, ...data } = ctx;
  return [
    'Plan the answer to this request. Reply with the JSON object only.',
    // the CEO flow: request.question is the member's TASK (written by the CEO); the user's own words are here for the names and dates
    ...(task ? ['<task>', `${task.direct ? 'The user works on a legal document directly with you (the legal writer): request.question is their instruction for the document; plan only the calcs its facts need (usually none).' : `This is one task of the team's answer, given to you by the CEO. request.question is your task. The user's own question was: ${JSON.stringify(task.userQuestion)}`}${task.typeHint ? `\nThe CEO matched it to the request type "${task.typeHint.he}": ${task.typeHint.how}` : ''}${task.documentHead ? `\nThe current document (its start): ${JSON.stringify(task.documentHead)}` : ''}`, '</task>'] : []),
    ...rulesBlock(ctx),
    ...(!live || live.first ? historyBlock(ctx, { last: 3 }) : []),
    // a live session: the answer the user got for the previous message (the planner did not see it)
    ...(live?.previousAnswer ? ['<previous_answer>', cut(live.previousAnswer), '</previous_answer>'] : []),
    ...scopeBlock(ctx),
    '<context>',
    contextJson(data, live?.sent),
    '</context>',
  ].join('\n');
}

// tasks (the CEO flow): the team's tasks this answer is written from — member, task, the expert's assessment, a failure
export function writePrompt(ctx, computed, plan, live = null, { tasks = null, signoff = null } = {}) {
  const parts = [
    `request.lang = ${ctx.request.lang}`,
    ...rulesBlock(ctx),
    ...(!live || live.first ? historyBlock(ctx, { withAnswers: true }) : []),
    ...(!live || live.first ? historyResultsBlock(ctx) : []),
    '<request>',
    JSON.stringify({ question: ctx.request.question, contextKind: ctx.request.contextKind, today: ctx.today, ...(ctx.request.replyTo ? { replyTo: ctx.request.replyTo } : {}) }),
    '</request>',
    ...(tasks?.length ? ['<tasks>', JSON.stringify(tasks.map((o) => ({ id: o.task.id, member: o.task.member, task: o.task.task, ...(o.opinion ? { opinion: o.opinion } : {}), ...(o.draft ? { document: { title: o.document?.title ?? o.draft.title, made: !!o.document, reply: o.draft.reply, missing: o.draft.missing } } : {}), ...(o.error ? { failed: o.error } : {}) }))), '</tasks>'] : []),
    ...scopeBlock(ctx),
    '<context>',
    contextJson({ locations: ctx.locations, roles: ctx.roles, shifts: ctx.shifts, object: ctx.object }, live?.sent),
    '</context>',
    '<results>',
    JSON.stringify(trimResults(computed.results || [], computed.file && !computed.file.show ? 10 : undefined, !!computed.file)),
    '</results>',
  ];
  if (computed.proposal) parts.push('<proposal>', JSON.stringify({ type: computed.proposal.type, op: computed.proposal.op, rule: computed.proposal.rule, before: computed.proposal.before, preview: computed.proposal.preview, text: computed.proposal.text, note: computed.proposal.note, company: computed.proposal.company, ops: computed.proposal.ops }), '</proposal>');
  if (computed.proposalError) parts.push('<proposal_error>', JSON.stringify(computed.proposalError), '</proposal_error>');
  // a file answer: the sheet that was made (the chat shows its link under the answer) or why it was not
  if (computed.file) parts.push('<file>', JSON.stringify({ kind: computed.file.kind, name: computed.file.name, rows: computed.file.rows, tabs: computed.file.tabs, show: computed.file.show }), '</file>');
  if (computed.fileError) parts.push('<file_error>', JSON.stringify(computed.fileError), '</file_error>');
  if (plan.note) parts.push(`planner note: ${plan.note}`);
  if (plan.ceoNote) parts.push('<ceo_note>', plan.ceoNote, '</ceo_note>');
  // the second pass of the Writer (its sign-off, owner 2026-12-26): what it found missing, the tasks the CEO added for it, its first draft
  if (signoff) parts.push('<signoff>', JSON.stringify({ missing: signoff.missing, need: signoff.need, addedTasks: signoff.added, firstDraft: cut(signoff.firstDraft || '', 6000) }), '</signoff>', 'This is your SECOND pass: the completion round you asked for ran (<signoff>.addedTasks; their results are in <results>, tagged). Write the FINAL answer now from everything — keep what was right in your first draft, add what came, and state in one plain line any part still missing and why. No [[incomplete]] line this time: you sign the answer off.');
  parts.push('Write the answer now (plain text, with a table only as the rules say).');
  return parts.join('\n');
}

/**
 * The Writer's request for the complete file (owner 2026-12-26, the Writer's Excel skill): a last line `[[file: { "title", "columns" }]]`
 * (or a bare `[[file]]`) in its answer. → { text: the answer without that line, file: { title, columns } | null }.
 */
/**
 * The Writer's refusal to sign the answer off (owner 2026-12-26): a last line `[[incomplete: { "missing", "need" }]]` in its answer.
 * → { text: the answer without that line, incomplete: { missing, need } | null }.
 */
// the text without the matched marker line (and the line break after it)
const dropLine = (s, m) => (s.slice(0, m.index) + s.slice(m.index + m[0].length).replace(/^\n/, '')).replace(/\n{3,}/g, '\n\n').trim();

export function extractSignoff(text) {
  const s = String(text || '');
  const m = /^[ \t]*\[\[\s*incomplete\s*(?::\s*([^\n]*?))?\s*\]\][ \t]*$/m.exec(s);
  if (!m) return { text: s.trim(), incomplete: null };
  let incomplete = { missing: null, need: null };
  if (m[1]) {
    try {
      const j = JSON.parse(m[1]);
      incomplete = { missing: typeof j.missing === 'string' ? j.missing.trim().slice(0, 600) || null : null, need: typeof j.need === 'string' ? j.need.trim().slice(0, 600) || null : null };
    } catch { /* a broken object: the Writer still refused; the CEO reads what the marker had */ incomplete = { missing: m[1].slice(0, 600), need: null }; }
  }
  return { text: dropLine(s, m), incomplete };
}

export function extractFileRequest(text) {
  const s = String(text || '');
  const m = /^[ \t]*\[\[\s*file\s*(?::\s*([^\n]*?))?\s*\]\][ \t]*$/m.exec(s);
  if (!m) return { text: s.trim(), file: null };
  let file = { title: null, columns: null };
  if (m[1]) {
    try {
      const j = JSON.parse(m[1]);
      file = { title: typeof j.title === 'string' ? j.title.trim().slice(0, 80) || null : null, columns: Array.isArray(j.columns) ? j.columns.filter((c) => typeof c === 'string' && c.trim()).slice(0, 60) : null };
    } catch { /* a broken object: the file is still asked for, named after the question */ }
  }
  if (file.columns && !file.columns.length) file.columns = null;
  return { text: dropLine(s, m), file };
}

/** The plan as the hub takes it: only well-formed calculation entries, the rest null. */
export function cleanPlan(plan) {
  const p = plan && typeof plan === 'object' ? plan : {};
  return {
    calcs: Array.isArray(p.calcs) ? p.calcs.filter((c) => c && typeof c.calc === 'string') : [],
    ops: Array.isArray(p.ops) ? p.ops : null,
    whatIf: Array.isArray(p.whatIf) ? p.whatIf : null,
    draft: typeof p.draft === 'string' ? p.draft : null,
    rule: p.rule && typeof p.rule === 'object' && !Array.isArray(p.rule) ? p.rule : null,
    payments: Array.isArray(p.payments) ? p.payments.filter((o) => o && typeof o === 'object') : null,
    // a file answer: { kind: 'sheet', title?, show? } — the rows go into a Google Sheet, the chat gets the link
    file: p.file && typeof p.file === 'object' && !Array.isArray(p.file) ? { kind: 'sheet', title: typeof p.file.title === 'string' ? p.file.title : null, show: p.file.show === true, columns: Array.isArray(p.file.columns) ? p.file.columns : null } : null,
    note: typeof p.note === 'string' ? p.note : null,
  };
}

/** The user's access as the roster needs it (ctx.user = { role, payroll }). */
const accessOf = (ctx) => ({ role: ctx.user?.role ?? null, isAdmin: ctx.user?.role === 'CHAIN_ADMIN', superAdmin: ctx.user?.role === 'CHAIN_ADMIN' && ctx.user?.superAdmin === true, payroll: !!ctx.user?.payroll, accounting: ctx.user?.role === 'CHAIN_ADMIN' || ctx.user?.role === 'ACCOUNTANT' });

/**
 * Which team member answers (runner/team): the pure rules first (lib/teamRouter.js), then the model router when the
 * rules give nothing, then the GM. A member the user may not ask → the GM (the answer's badge still says who it was for).
 * @returns {Promise<{ route, step }>}  step = the router's model call when it ran (for meta.models)
 */
export async function decideRoute(ctx, team = null) {
  const question = ctx.request?.question || '';
  const area = ctx.request?.area || null;
  const history = Array.isArray(ctx.history) ? ctx.history : [];
  const lastRole = history.length ? history[history.length - 1].role || null : null;
  let route = routeByRules(question, { area, attachment: !!ctx.attachment, lastRole, contextKind: ctx.request?.contextKind || null });
  let step = null;
  if (!route && team?.router) {
    const t0 = Date.now();
    try {
      const r = await team.router.call(routerPrompt(question, { area, lastRole }));
      step = { step: 'route', model: r.model ?? 'router', costUsd: r.costUsd ?? 0, inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null, ms: Date.now() - t0 };
      route = normalizeRoute(parseJsonObject(r.text), question);
    } catch (e) {
      team.log?.error?.(`[joya] router failed, GM answers: ${e.message}`);
    }
  }
  if (!route) route = { ...GM_ROUTE };
  if (!roleAllowed(route.role, accessOf(ctx))) route = { ...GM_ROUTE, by: 'access', wanted: route.role };
  // a member with no opinion step, or a team without an advisor: data only
  if (!roleOf(route.role).advice || (team && !team.advisor)) route = { ...route, mode: 'data', depth: null, adviser: null };
  // the adviser (the CPA on the analyst's data, 2026-12-04): only a member the user may ask, else the member's own assessment
  if (route.adviser && (route.mode === 'data' || !roleAllowed(route.adviser, accessOf(ctx)))) route = { ...route, adviser: null };
  return { route, step };
}

/** A promise with a time limit: the model may go on, the request does not wait for it (owner 2026-12-05: "no more than 1 minute"). */
/** The promise fails with HALTED the moment the user's stop arrives (a computation in the hub cannot be killed, but the run moves on). */
function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(haltedError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(haltedError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
function withDeadline(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), Math.max(ms, 1));
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

const l0 = (ctx) => (ctx.request?.lang === 'en' ? 'en' : 'he');
const stepOf = (name, r, t0, extra = {}) => ({ step: name, model: r.model ?? null, costUsd: r.costUsd ?? 0, inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null, ms: Date.now() - t0, ...extra });
const CEO_TIMEOUT_MS = 60_000;

/**
 * @param {object} p
 * @param {number} p.id
 * @param {object} p.hub      { get(path), post(path, body) } → parsed JSON
 * @param {object} p.planner  { call(prompt) → { text } } — the planner of every task when no team is given (the runner test)
 * @param {object} p.writer   { call(prompt) → { text } } — the writer when no team is given
 * @param {object} [p.sessions]  ChatSessions (session.js): the live planner sessions; without it every call is one-time
 * @param {string} [p.instructionsVersion]  stored with the answer (the team gives each member its own)
 * @param {object} [p.team]   the AI team (index.js): { models(role) → { planner, version }, ceo(access) → model, writerFor(members) →
 *   { call, version }, advisor(depth, role, speciality) → model, adviceAllowed(ctx) → boolean, router?, log }; without `ceo` the word
 *   rules make the one task (the old flow), without `advisor` every task is data only
 */
export async function handle({ id, hub, planner, writer, sessions = null, log = console, instructionsVersion = null, team = null }) {
  const started = Date.now();
  const claimed = await hub.post(`/joya/ai/runner/${id}/claim`, {});
  if (!claimed?.claimed) return { skipped: true };
  const steps = [];
  let cost = 0;
  let lang = 'he';
  // progress and the stop button (owner 2026-12-26: "instead of 'no answer' after 150 s the client asks for the status; the answer says in
  // a few words what was done so far and what is left; a halt button is part of it"): every stage reports to the hub (meta.progress, the
  // chat shows it), the hub answers with the user's stop request, and a heartbeat repeats the last report every HEARTBEAT_MS while a
  // model works — so the hub knows the request is alive and the stop is seen within seconds
  const halt = new AbortController();
  const prog = { stage: null, done: [], left: [], note: null };
  const report = async (stage, { done = prog.done, left = prog.left, note = null } = {}) => {
    Object.assign(prog, { stage, done, left, note });
    try {
      const r = await hub.post(`/joya/ai/runner/${id}/progress`, { stage, done: [...done], left: [...left], note, elapsedMs: Date.now() - started });
      if (r?.halt && !halt.signal.aborted) halt.abort();
    } catch {}
    return halt.signal.aborted;
  };
  const checkHalt = () => {
    if (halt.signal.aborted) throw haltedError();
  };
  let heartbeat = null;
  try {
    const ctx = await hub.get(`/joya/ai/runner/${id}/context`);
    const access = accessOf(ctx);
    const question = ctx.request?.question || '';
    lang = ctx.request?.lang === 'en' ? 'en' : 'he';
    const P = progressWords(lang);
    const who = (m) => badgeOf(m, null, lang);
    heartbeat = setInterval(() => report(prog.stage).catch(() => {}), HEARTBEAT_MS);
    heartbeat.unref?.();
    const add = (name, r, t0, extra) => {
      steps.push(stepOf(name, r, t0, extra));
      cost += r.costUsd ?? 0;
    };
    // 1. the word rules: the CEO's hint, and the whole task when there is no CEO (or the CEO fails)
    const { route: hint, step: routeStep } = await decideRoute(ctx, team && !team.ceo ? team : null);
    if (routeStep) {
      steps.push(routeStep);
      cost += routeStep.costUsd ?? 0;
    }
    const fallback = taskFromRoute(hint, question);
    // 2. the CEO's triage: a clarification, or the tasks
    let triage = { clarify: null, tasks: [fallback], note: null, tool: null, by: hint.by || 'rules' };
    const history = Array.isArray(ctx.history) ? ctx.history : [];
    const lastRole = history.length ? history[history.length - 1].role || null : null;
    // the user works directly with the legal writer on a document (owner 2026-12-05: "switch to work directly with the writer to discuss
    // and optimize the document"): no CEO — one task to the writer with the user's instruction, the document comes with the context
    const direct = ctx.request?.direct?.member === 'drafter' && ctx.request.direct.document?.id && roleAllowed('drafter', access) ? ctx.request.direct : null;
    if (direct) triage = { clarify: null, tasks: [{ id: 1, member: 'drafter', task: question, mode: 'data', depth: null, speciality: null, adviser: null, direct: true }], note: null, tool: null, by: 'direct' };
    // the fast path for the recurring reports (owner 2027-01-01; lib/fastPath.js): a question that names a known report type by its words
    // alone skips the CEO's triage — the type's member gets it as its task at once, and the fast Writer model writes the answer
    const fast = !direct && !ctx.request?.replyTo && team?.ceo && team.fastPath !== false ? fastPath(question, { history, attachment: !!ctx.attachment, direct: !!ctx.request?.direct, allowed: (m) => memberAllowed(m, access), lang }) : null;
    if (direct) { /* the legal writer's dialogue: no CEO, no fast path */ } else if (fast) {
      triage = { clarify: null, tasks: [{ id: 1, member: fast.member, task: fast.task, type: fast.type, mode: 'data', depth: null, speciality: null, adviser: null }], note: fast.assumed ? `Fast path: the period was not said; the member's default applies (${fast.assumed[0].value}) — say it in one short line at the start.` : null, tool: fast.tool, by: 'fast', assumed: fast.assumed, reuse: false, options: null };
      log.info?.(`[joya] #${id} fast path: ${fast.type} → ${fast.member}`);
    } else if (team?.ceo) {
      await report('ceo', { done: [], left: [P.triage, P.tasksLeft, P.writeLeft] });
      const t0 = Date.now();
      try {
        const r = await withDeadline(team.ceo(access).call(ceoPrompt({ ctx, scopeLine: scopeLine(ctx), hint })), CEO_TIMEOUT_MS, 'the CEO');
        add('ceo', r, t0);
        triage = { ...normalizeTriage(parseJsonObject(r.text), access, { fallback }), by: 'ceo' };
      } catch (e) {
        log.error?.(`[joya] #${id} the CEO failed, the word rules assemble the team: ${e.message}`);
      }
      // never two clarifications in a row: the user's reply is the answer, or the best assumption
      if (triage.clarify && lastRole === 'ceo') triage = { ...triage, clarify: null, tasks: triage.tasks.length ? triage.tasks : [fallback] };
    }
    const dataOnly = (t) => ({ ...t, mode: 'data', depth: null, adviser: null });
    if (!team?.advisor) triage.tasks = triage.tasks.map(dataOnly);
    // 3. a clarification goes back to the user at once; their reply is the next question of the chat
    if (triage.clarify) {
      const teamMeta = { role: 'ceo', mode: 'clarify', depth: null, speciality: null, by: triage.by, badge: ctx.request.lang === 'en' ? 'CEO' : 'מנכ"ל', members: [], ...(triage.options ? { options: triage.options } : {}) };
      await hub.post(`/joya/ai/runner/${id}/answer`, { answer: triage.clarify, meta: { durationMs: Date.now() - started, model: steps.at(-1)?.model ?? null, instructionsVersion, costUsd: cost, calcs: [], teamRules: [], unverifiedNumbers: [], team: teamMeta, models: steps } });
      log.info?.(`[joya] #${id} the CEO asked the user to clarify in ${Date.now() - started} ms`);
      return { answered: true, clarify: triage.clarify, triage };
    }
    // 4. the rounds: every task of a round in parallel, each under its own deadline; the computes one after the other (the hub keeps
    //    them all on the request); then the CEO's merge, and one more round when it asks for one
    const outcomes = [];
    const used = new Map(); // live sessions used, by key
    let computeChain = Promise.resolve();
    let first = true;
    const compute = (body) => {
      const merge = !first;
      first = false;
      const p = computeChain.then(() => hub.post(`/joya/ai/runner/${id}/compute`, { ...body, merge }));
      computeChain = p.catch(() => {});
      return p;
    };
    let tasks = triage.tasks;
    let note = triage.note;
    // the memory of results (owner 2026-12-31): the Writer takes what the tasks do not bring from the stored results of the earlier answers
    const memory = historyResults(ctx);
    if (triage.reuse && memory.length) note = `${note ? `${note}\n` : ''}REUSE: the earlier results in <history_results> are data for this answer — take from them every number the new results lack${tasks.length ? '' : ' (no new task ran: the whole answer is written from them)'}.`;
    else if (triage.reuse && !memory.length && !tasks.length) tasks = [fallback]; // nothing to reuse after all: the word rules' task
    // the tool (owner 2026-12-05): the app adds the link under the answer; the Writer says so in one line
    const tool = triage.tool ? { path: triage.tool, label: toolLabel(triage.tool, ctx.request.lang) } : null;
    if (tool) note = `${note ? `${note}\n` : ''}A link to the tool "${tool.label}" is shown under the answer: say in one short line that the full view is there. No URL.`;
    let round = 0;
    const taskLines = (got) => got.map((o) => (o.error ? P.taskFailed(who(o.task.member)) : P.taskDone(who(o.task.member), (o.computed?.results || []).length)));
    while (tasks.length && round < MAX_ROUNDS) {
      round++;
      checkHalt();
      await report('tasks', { done: [...prog.done, ...(round === 1 && triage.by === 'ceo' ? [P.triageDone(tasks.length)] : round === 1 && triage.by === 'fast' ? [P.fast] : [])], left: [P.tasksRun(tasks.map((t) => who(t.member))), ...(team?.ceo && triage.by !== 'fast' ? [P.merge] : []), P.writeLeft] });
      const got = await Promise.all(tasks.map((task) => runTask({ id, ctx, hub, team, sessions, planner, task, round, steps, add, log, compute, used, signal: halt.signal })));
      outcomes.push(...got);
      prog.done.push(...taskLines(got));
      if (!team?.ceo || round >= MAX_ROUNDS) break;
      if (outcomes.length < 2 && !outcomes.some((o) => o.error)) break; // one good task: nothing to merge, no second round
      checkHalt();
      await report('merge', { left: [P.merge, P.writeLeft] });
      const t0 = Date.now();
      let merge = { drop: [], next: [], note: null };
      try {
        const r = await withDeadline(team.ceo(access).call(mergePrompt({ ctx, round, outcomes, remainingRounds: MAX_ROUNDS - round })), CEO_TIMEOUT_MS, 'the CEO');
        add('merge', r, t0);
        merge = normalizeMerge(parseJsonObject(r.text), access, outcomes.map((o) => o.task.id));
      } catch (e) {
        log.error?.(`[joya] #${id} the CEO's merge failed, the writer gets everything: ${e.message}`);
      }
      for (const o of outcomes) if (merge.drop.includes(o.task.id)) o.dropped = true;
      if (merge.note) note = note ? `${note}\n${merge.note}` : merge.note;
      const maxId = Math.max(0, ...outcomes.map((o) => o.task.id));
      tasks = (team.advisor ? merge.next : merge.next.map(dataOnly)).map((t, i) => ({ ...t, id: maxId + i + 1, round: round + 1 }));
    }
    // 5. what goes to the writer: the kept tasks, their results (a result both brought once), the one proposal, the file.
    //    The Writer SIGNS THE ANSWER OFF (owner 2026-12-26: "if the answer is not correct or full it is its duty to tell the CEO for
    //    completion or look back in the history"): when its answer ends with [[incomplete: …]] and the CEO is there, the CEO orders the
    //    completing tasks (one completion round at most), they run, and the Writer writes again with everything.
    let kept;
    let allResults;
    let merged;
    let plan;
    let single = null;
    let text = '';
    let writerModel = null;
    let writerVersion = null;
    let signoff = null;
    let autoFile = false;
    const assemble = () => {
      kept = outcomes.filter((o) => !o.dropped);
      // nothing at all came back: the request fails cleanly (the user can ask again) rather than an answer about nothing — except a
      // reuse answer with no task at all, written from the memory of results
      if (kept.length && kept.every((o) => o.error)) throw new Error(kept[0]?.error || 'no task answered');
      const seen = new Set();
      allResults = [];
      for (const o of kept) for (const r of o.computed?.results || []) {
        const k = JSON.stringify([r.calc, r.params ?? null]);
        if (seen.has(k)) continue;
        seen.add(k);
        allResults.push(kept.length > 1 ? { ...r, task: o.task.id } : r);
      }
      const pick = (f) => kept.map((o) => o.computed?.[f]).find(Boolean) || null;
      merged = { results: allResults, proposal: pick('proposal'), proposalError: pick('proposalError'), file: pick('file'), fileError: pick('fileError') };
      plan = { note: kept.map((o) => o.plan?.note).filter(Boolean).join(' | ') || null, ceoNote: note };
      single = kept.length === 1 ? kept[0] : null;
    };
    for (let pass = 1; ; pass++) {
      assemble();
      if (single && single.task.mode === 'advice' && single.opinion && !single.error) {
        text = single.opinion; // a pure explanation: the expert's own words, no writer
        break;
      }
      if (single && single.draft && !single.error) {
        text = single.draft.reply || (single.document ? (l0(ctx) === 'en' ? 'The draft is ready — the links are below.' : 'הטיוטה מוכנה — הקישורים למטה.') : ''); // the legal writer's own reply: the document is in Drive, no Writer
        break;
      }
      const wr = team?.writerFor ? team.writerFor(kept.map((o) => o.task.member), { fast: triage.by === 'fast' }) : writer;
      writerVersion = wr?.version ?? null;
      checkHalt();
      await report('write', { left: [P.writeLeft] });
      const t0 = Date.now();
      const w = await wr.call(writePrompt(ctx, merged, plan, null, { tasks: kept.length > 1 || kept.some((o) => o.opinion || o.error) || signoff ? kept : null, signoff: pass > 1 ? signoff : null }), { signal: halt.signal, onSlow: (ms) => report('write', { note: P.writing(Math.round(ms / 1000)) }) });
      add('write', w, t0);
      writerModel = w.model ?? null;
      const so = extractSignoff(w.text);
      // the Writer refuses to sign off (first pass only, and only with a CEO): the completion round
      if (so.incomplete && pass === 1 && team?.ceo) {
        signoff = { missing: so.incomplete.missing, need: so.incomplete.need, firstDraft: extractFileRequest(so.text).text, added: [], completed: false };
        const t1 = Date.now();
        let more = { drop: [], next: [], note: null };
        try {
          round++;
          const r = await withDeadline(team.ceo(access).call(completionPrompt({ ctx, round: round - 1, outcomes, missing: signoff.missing, need: signoff.need })), CEO_TIMEOUT_MS, 'the CEO');
          add('completion', r, t1);
          more = normalizeMerge(parseJsonObject(r.text), access, outcomes.map((o) => o.task.id));
        } catch (e) {
          log.error?.(`[joya] #${id} the CEO's completion failed, the Writer's first answer stands: ${e.message}`);
        }
        if (more.note) note = note ? `${note}\n${more.note}` : more.note;
        const maxId = Math.max(0, ...outcomes.map((o) => o.task.id));
        const next = (team.advisor ? more.next : more.next.map(dataOnly)).map((t, i) => ({ ...t, id: maxId + i + 1, round }));
        if (!next.length) {
          // nothing more can be brought: the first answer stands (the Writer stated the gap in it, as its rules say)
          log.info?.(`[joya] #${id} the Writer found the answer incomplete (${signoff.missing}); the CEO had no task to add`);
          text = so.text;
          break;
        }
        for (const o of outcomes) if (more.drop.includes(o.task.id)) o.dropped = true;
        checkHalt();
        await report('completion', { done: [...prog.done, P.incomplete(signoff.missing)], left: [P.tasksRun(next.map((t) => who(t.member))), P.writeLeft] });
        const got = await Promise.all(next.map((task) => runTask({ id, ctx, hub, team, sessions, planner, task, round, steps, add, log, compute, used, signal: halt.signal })));
        outcomes.push(...got);
        prog.done.push(...taskLines(got));
        signoff.added = next.map((t) => ({ id: t.id, member: t.member, task: t.task }));
        signoff.completed = true;
        log.info?.(`[joya] #${id} the Writer found the answer incomplete (${signoff.missing}); the CEO added ${next.length} task${next.length === 1 ? '' : 's'}`);
        continue;
      }
      text = so.text;
      break;
    }
    if (writerModel) {
      // the Writer asked for the complete file (its Excel skill, owner 2026-12-26): the hub runs the calcs again with every row and
      // makes the Google Sheet; the chat shows it from meta.file. A file the plan already made wins; a failure is told in one line.
      const fr = extractFileRequest(text);
      text = fr.text;
      // NEVER A CUT LIST (owner 2026-12-31: eight answers admitted the model saw only the first 15 / 30 / 100 rows; on 2026-11-15 four
      // attempts gave a 15-row Excel): when a result list was cut for the Writer, no file exists, and the user wanted rows (list words
      // in the question, or the answer holds a table), the complete file is made even when the Writer did not ask for it
      const cut = cutLists(allResults);
      if (!fr.file && !merged.file && cut.length && wantsRows(question, text)) {
        fr.file = { title: null, columns: null, auto: true };
        log.info?.(`[joya] #${id} a list was cut (${cut.map((c) => `${c.calc}: ${c.rows}`).join(', ')}) and the Writer made no file: the complete file is made`);
      }
      if (fr.file && !merged.file) {
        await report('file', { done: [...prog.done, P.written], left: [P.file] });
        const t1 = Date.now();
        let made;
        try {
          made = await hub.post(`/joya/ai/runner/${id}/file`, fr.file);
        } catch (e) {
          made = { fileError: { code: 'ERROR', message: e.message } };
        }
        if (made?.file) {
          merged.file = made.file;
          if (fr.file.auto) autoFile = true;
          if (fr.file.auto) text = `${text}\n${l0(ctx) === 'en' ? `The complete list (${made.file.rows ?? '?'} rows) is in the file under the answer.` : `הרשימה המלאה (${made.file.rows ?? '?'} שורות) בקובץ שמתחת לתשובה.`}`;
          log.info?.(`[joya] #${id} the ${fr.file.auto ? "system's" : "Writer's"} file: ${made.file.rows ?? '?'} rows in ${Date.now() - t1} ms`);
        } else {
          merged.fileError = made?.fileError || { code: 'ERROR', message: 'no file' };
          const why = merged.fileError.message || merged.fileError.code;
          text = `${text}\n${l0(ctx) === 'en' ? `The complete file could not be made (${why}); the rows above are what fits here.` : `לא ניתן היה ליצור את הקובץ המלא (${why}); השורות למעלה הן מה שנכנס כאן.`}`;
          log.warn?.(`[joya] #${id} the Writer's file failed: ${why}`);
        }
      }
      // every assessment reaches the user, with its title and its closing line
      for (const o of kept) {
        if (!o.opinion) continue;
        const r = roleOf(o.advRole);
        const l = ctx.request.lang === 'en' ? 'en' : 'he';
        const title = r.title?.[l];
        const closing = r.closing?.[l];
        if (title && !text.includes(title)) text = text ? `${text}\n\n${o.opinion}` : o.opinion;
        else if (closing && !text.includes(closing)) text = `${text}\n${closing}`;
      }
    }
    const draftOnly = !!(single && single.draft && !single.error);
    // money in whole ₪, cut down; table totals are recalculated by the system from the table's rows; missing numbers in a table are 0 (owner)
    const { text: answer, totals } = draftOnly ? { text, totals: [] } : fillTotals(floorMoney(text));
    // in a live session the answer may also quote the results of the earlier questions of the conversation
    const past = [...used.values()].flatMap((s) => s.past);
    // a legal writer's reply names law sections and the document's own numbers — not data numbers to verify
    // the memory of results is data too (owner 2026-12-31): a number reused from an earlier answer's stored results is a known number
    const unverified = draftOnly ? [] : unverifiedNumbers(answer, totals, allResults, past, merged.proposal, question, ctx.today, ctx.object, ctx.shifts, ctx.locations, memory.map((m) => m.results));
    const members = [...new Set(kept.map((o) => o.task.member))];
    const lead = single ? single.task : null;
    const l = ctx.request.lang === 'en' ? 'en' : 'he';
    const ceoBadge = l === 'en' ? 'CEO' : 'מנכ"ל';
    const badge = single ? badgeOf(lead.member, lead.speciality, l) : members.length ? `${ceoBadge} ${l === 'en' ? 'with' : 'עם'} ${members.map((m) => badgeOf(m, null, l)).join(', ')}` : l === 'en' ? 'CEO (from the chat memory)' : 'מנכ"ל (מזיכרון הצ׳אט)';
    const modes = new Set(kept.map((o) => o.task.mode));
    const mode = single ? (single.draft ? 'draft' : lead.mode) : modes.has('both') || modes.has('advice') ? 'both' : 'data';
    const document = kept.map((o) => o.document).find(Boolean) || null;
    const drafted = kept.find((o) => o.draft);
    const advised = kept.find((o) => o.opinion && o.task.adviser);
    const wanted = kept.find((o) => o.task.wanted)?.task.wanted || null;
    const teamMeta = {
      role: single ? lead.member : 'ceo',
      members,
      mode,
      depth: single ? lead.depth : null,
      speciality: single ? lead.speciality : null,
      by: triage.by,
      badge,
      rounds: round,
      ...(advised ? { adviser: advised.task.adviser, adviserBadge: badgeOf(advised.task.adviser, null, l) } : {}),
      ...(wanted ? { wanted } : {}),
      ...(kept.some((o) => o.capped) ? { capped: true } : {}),
      ...(kept.some((o) => o.error) ? { failedTasks: kept.filter((o) => o.error).map((o) => ({ member: o.task.member, error: o.error })) } : {}),
      ...(lastRole === 'ceo' ? { afterClarify: true } : {}),
      ...(tool ? { tool } : {}),
      ...(kept.some((o) => o.task.type) ? { types: [...new Set(kept.map((o) => o.task.type).filter(Boolean))] } : {}),
      ...(direct ? { direct: true } : {}),
      ...(drafted ? { draft: { changed: !!(drafted.document && !drafted.document.unchanged), missing: drafted.draft.missing || [], ...(drafted.draftError ? { error: drafted.draftError } : {}) } } : {}),
      ...(signoff ? { signoff: { missing: signoff.missing, need: signoff.need, completed: signoff.completed, tasks: signoff.added.length } } : {}),
      // what the CEO assumed (owner 2026-12-31): the chat shows them as chips the user taps to change
      ...(triage.assumed ? { assumed: triage.assumed } : {}),
      ...(triage.reuse && memory.length ? { reuse: memory.map((m) => m.item) } : {}),
      ...(triage.by === 'fast' ? { fast: true } : {}),
      ...(autoFile ? { autoFile: true } : {}),
    };
    const version = single && team?.models ? team.models(lead.member).version ?? instructionsVersion : instructionsVersion;
    await hub.post(`/joya/ai/runner/${id}/answer`, {
      answer,
      meta: { durationMs: Date.now() - started, model: writerModel, instructionsVersion: version, ...(writerVersion ? { writerVersion } : {}), costUsd: cost, calcs: allResults.map((c) => c.calc), teamRules: (ctx.teamRules || []).map((r) => r.id), unverifiedNumbers: unverified, plannerNote: plan.note, team: teamMeta, models: steps, ...(document ? { document } : {}), ...(used.size ? { liveTurn: Math.max(...[...used.values()].map((s) => s.turn)) } : {}) },
    });
    for (const s of used.values()) sessions?.setLastAnswer?.(s.key, answer);
    log.info?.(`[joya] #${id} answered by ${teamMeta.role}${members.length > 1 ? ` (${members.join(', ')})` : ''}/${mode} in ${Date.now() - started} ms (${round} round${round === 1 ? '' : 's'}, ${kept.length} task${kept.length === 1 ? '' : 's'}, ${allResults.length} calcs${merged.proposal ? ', proposal' : ''}${kept.some((o) => o.opinion) ? ', opinion' : ''}${unverified.length ? `, ${unverified.length} unverified numbers` : ''})`);
    const route = single ? { role: lead.member, mode: lead.mode, depth: lead.depth, speciality: lead.speciality, adviser: lead.adviser, by: triage.by, ...(lead.wanted ? { wanted: lead.wanted } : {}) } : { role: 'ceo', members, mode, by: triage.by };
    return { answered: true, unverified, answer, results: trimResults(allResults), route, outcomes, triage, ...(document ? { document } : {}) };
  } catch (e) {
    if (e.code === 'HALTED' || e.code === 'TIMEOUT') {
      // the user pressed stop, or the Writer passed its hard limit: a short answer — what was done, what was left — never "no answer"
      const P = progressWords(lang);
      const secs = Math.round((Date.now() - started) / 1000);
      const text = [e.code === 'HALTED' ? P.stopped(secs) : P.timedOut(secs), prog.done.length ? `${P.done}: ${prog.done.join(' · ')}` : null, prog.left.length ? `${P.notDone}: ${prog.left.join(' · ')}` : null].filter(Boolean).join('\n');
      log.info?.(`[joya] #${id} ${e.code === 'HALTED' ? 'stopped by the user' : 'the Writer passed its hard limit'} after ${secs} s (${prog.done.length} step${prog.done.length === 1 ? '' : 's'} done)`);
      await hub
        .post(`/joya/ai/runner/${id}/answer`, {
          answer: text,
          meta: { durationMs: Date.now() - started, model: steps.at(-1)?.model ?? null, instructionsVersion, costUsd: cost, calcs: [], teamRules: [], unverifiedNumbers: [], models: steps, team: { role: 'ceo', members: [], mode: 'data', depth: null, speciality: null, by: 'rules', badge: lang === 'en' ? 'CEO' : 'מנכ"ל' }, ...(e.code === 'HALTED' ? { halted: true } : { timedOut: true }), progress: prog },
        })
        .catch(() => {});
      return { stopped: e.code, answer: text };
    }
    log.error?.(`[joya] #${id} failed: ${e.message}`);
    await hub.post(`/joya/ai/runner/${id}/answer`, { failed: true, error: e.message.slice(0, 500) }).catch(() => {});
    return { failed: true, error: e.message };
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

const HEARTBEAT_MS = 10_000;
const TRIM_KEEP = 60;
/** The result lists that were cut for the Writer (more than TRIM_KEEP rows): [{ calc, rows }]. */
export function cutLists(results) {
  const out = [];
  for (const r of results || []) {
    if (r.result === undefined) continue;
    let max = 0;
    JSON.stringify(r.result, (k, v) => {
      if (Array.isArray(v) && v.length > max) max = v.length;
      return v;
    });
    if (max > TRIM_KEEP) out.push({ calc: r.calc, rows: max });
  }
  return out;
}
const LIST_WORDS = /\b(all|every|list|rows?|file|excel|sheet|export|download|table|detailed?|full|complete)\b|כל ה|כולם|כולן|רשימ|שורות|קובץ|אקסל|גיליון|ייצוא|להוריד|טבל|מפורט|מלא|פירוט/i;
/** Did the user want the rows? List words in the question, or a table in the written answer. */
export function wantsRows(question, answer) {
  return LIST_WORDS.test(String(question || '')) || /^\s*\|.*\|\s*$/m.test(String(answer || ''));
}
/** The calcs that read several sources per month over a period: their task may take up to SLOW_TASK_TIMEOUT_MS (3 minutes). */
export const SLOW_CALCS = new Set(['vat_report', 'vat_input', 'vat_statement']);
export const SLOW_TASK_TIMEOUT_MS = 180_000;
/** The progress words the chat shows (short, the user's language). */
export function progressWords(lang) {
  const en = lang === 'en';
  const list = (names) => names.join(', ');
  return {
    triage: en ? 'the CEO reads the request' : 'המנכ"ל קורא את הבקשה',
    fast: en ? 'a known report: straight to the team member' : 'דוח מוכר: ישר לחבר הצוות',
    triageDone: (n) => (en ? `the CEO gave ${n} task${n === 1 ? '' : 's'}` : `המנכ"ל חילק ${n === 1 ? 'משימה אחת' : `${n} משימות`}`),
    tasksLeft: en ? "the members' tasks" : 'המשימות של חברי הצוות',
    tasksRun: (names) => (en ? `${list(names)} working` : `${list(names)} עובד/ים`),
    taskDone: (name, calcs) => (en ? `${name}: ${calcs} calc${calcs === 1 ? '' : 's'} done` : `${name}: ${calcs === 1 ? 'חישוב אחד בוצע' : `${calcs} חישובים בוצעו`}`),
    taskFailed: (name) => (en ? `${name}: failed` : `${name}: נכשל`),
    merge: en ? 'the CEO merges' : 'המנכ"ל ממזג',
    writeLeft: en ? 'writing the answer' : 'כתיבת התשובה',
    writing: (s) => (en ? `the Writer is still writing (${s} s)` : `הכותב/ת עדיין כותב/ת (${s} שניות)`),
    written: en ? 'the answer is written' : 'התשובה נכתבה',
    incomplete: (what) => (en ? `the Writer asked for a completion: ${what}` : `הכותב/ת ביקש/ה השלמה: ${what}`),
    file: en ? 'making the Google Sheet' : 'יצירת קובץ ה-Google Sheet',
    stopped: (s) => (en ? `Stopped at your request after ${s} s.` : `הופסק לבקשתך אחרי ${s} שניות.`),
    timedOut: (s) => (en ? `The Writer did not finish the answer in time (${s} s).` : `הכותב/ת לא סיים/ה את התשובה בזמן (${s} שניות).`),
    done: en ? 'Done' : 'בוצע',
    notDone: en ? 'Not done' : 'לא בוצע',
  };
}

/**
 * One task of the team: the member's plan (its live session of this chat when there is one), the compute, the expert's assessment
 * when the task asks for one — all under TASK_TIMEOUT_MS. A failure is returned, never thrown: the other tasks go on and the
 * writer says what is missing.
 */
async function runTask({ id, ctx, hub, team, sessions, planner, task, round, steps, add, log, compute, used, signal = null }) {
  const started = Date.now();
  const member = task.member;
  // the legal writer's document (Opus) takes longer than a data task: its own limit (owner: a minute for the tasks; a document is the exception)
  const drafting = member === 'drafter' && !!team?.drafter;
  let deadline = started + (drafting ? DRAFT_TIMEOUT_MS : TASK_TIMEOUT_MS);
  const left = () => deadline - Date.now();
  // the current document of a dialogue with the writer (ctx.request.direct, from the hub: the Doc's text); the planner gets only its start
  const doc = ctx.request?.direct?.document || null;
  const { direct: _d, ...reqRest } = ctx.request || {};
  // the member's planner sees only the calcs of its own groups (lib/calcGroups.js); request.question is the task
  const typeDef = task.type ? REQUEST_TYPES.find((t) => t.id === task.type) : null;
  const rctx = { ...ctx, request: { ...reqRest, question: task.task, ...(task.direct ? { direct: { member: 'drafter', document: { id: doc?.id, title: doc?.title, version: doc?.version } } } : {}) }, task: { userQuestion: ctx.request?.question, id: task.id, round, ...(task.direct ? { direct: true } : {}), ...(task.direct && doc?.text ? { documentHead: String(doc.text).slice(0, 3000) } : {}), ...(typeDef ? { typeHint: { he: typeDef.he, how: typeDef.how } } : {}) }, calculations: calcsFor(member, ctx.calculations || []) };
  const out = { task, plan: cleanPlan({}), computed: { results: [] }, opinion: null, advRole: null, error: null, capped: false, ms: 0, draft: null, document: null, draftError: null };
  const work = async (pl, lv) => {
    if (task.mode !== 'advice') {
      let t0 = Date.now();
      let p = await withDeadline(pl.call(planPrompt(rctx, lv), { signal }), left(), `${member}'s planner`);
      add('plan', p, t0, { member });
      let raw;
      try {
        raw = parseJsonObject(p.text);
      } catch (e) {
        // one retry with the error, then give up (a live session has the request already)
        const again = `Your previous reply was not valid JSON (${e.message}). Reply with the JSON object only.`;
        t0 = Date.now();
        p = await withDeadline(pl.call(lv ? again : `${planPrompt(rctx)}\n\n${again}`, { signal }), left(), `${member}'s planner`);
        add('plan', p, t0, { member });
        raw = parseJsonObject(p.text);
      }
      out.plan = cleanPlan(raw);
    }
    // a pure explanation plans nothing: compute still records the (empty) plan and returns the request's results shape
    const plan = out.plan;
    // a slow calculation (the VAT reports: three sources per month over the period, owner 2026-12-26 "a report over several months")
    // gets more than the minute — the chat shows the progress meanwhile
    if ((plan.calcs || []).some((c) => SLOW_CALCS.has(c.calc))) deadline = Math.max(deadline, started + SLOW_TASK_TIMEOUT_MS);
    if (signal?.aborted) throw haltedError(); // the stop arrived during the plan: no computation is started
    out.computed = await withDeadline(abortable(compute({ calcs: plan.calcs, ops: plan.ops, whatIf: plan.whatIf, draft: plan.draft, rule: plan.rule, payments: plan.payments, file: plan.file }), signal), left(), 'the computation');
    if (task.mode !== 'data' && team?.advisor) {
      const depth = team.adviceAllowed?.(ctx) === false ? 'explain' : task.depth; // past the daily cap the opinion runs on the cheaper model
      out.advRole = task.adviser || member; // the CPA writes the assessment on the analyst's data when the task says so
      const adv = team.advisor(depth, out.advRole, task.speciality);
      const t0 = Date.now();
      const a = await withDeadline(adv.call(advicePrompt({ ctx: rctx, scopeLine: scopeLine(ctx), results: out.computed.results || [], dataAnswer: null, route: { ...task, depth } }), { signal }), left(), `${out.advRole}'s assessment`);
      add('advice', a, t0, { member: out.advRole });
      out.opinion = formatOpinion(out.advRole, a.text, ctx.request.lang);
      out.capped = depth !== task.depth;
    }
    // the legal writer (2026-12-05): the document from the facts, on the draft model; saved by the hub as a Google Doc in Drive
    if (drafting) {
      const t0 = Date.now();
      const current = task.direct && doc?.text ? { title: doc.title, text: doc.text, version: doc.version } : null;
      const d = await withDeadline(team.drafter().call(draftPrompt({ ctx: rctx, scopeLine: scopeLine(ctx), results: out.computed.results || [], document: current, turns: task.direct ? documentTurns(ctx.history, doc?.id) : [] }), { signal }), left(), "the legal writer");
      add('draft', d, t0, { member });
      out.draft = normalizeDraft(parseJsonObject(d.text), { lang: ctx.request.lang, fallbackTitle: doc?.title || null });
      if (out.draft.document) {
        try {
          out.document = await hub.post(`/joya/ai/runner/${id}/document`, { title: out.draft.title, markdown: out.draft.document, member });
        } catch (e) {
          out.draftError = e.message;
          log.error?.(`[joya] #${id} the document could not be saved: ${e.message}`);
          out.draft.reply = `${out.draft.reply}\n${ctx.request.lang === 'en' ? 'The document could not be saved to Drive' : 'המסמך לא נשמר בדרייב'} (${e.message.slice(0, 160)}).`;
        }
      } else if (task.direct && doc) out.document = { ...doc, text: undefined, unchanged: true }; // the writer only answered: the same document stays
    }
  };
  try {
    const pl = team?.models ? team.models(member).planner : planner;
    const key = ctx.chat?.key ? `${ctx.chat.key}:${member}` : null;
    if (!sessions || !key) await work(pl, null);
    else {
      // the questions of one chat go one after the other through its live session — one session per chat AND member
      await sessions.run(key, async () => {
        const s = sessions.open({ ...ctx.chat, key, role: member }, id);
        if (!s) return work(pl, null);
        used.set(key, { key, past: [...s.pastResults], turn: s.turns + 1 });
        try {
          await work(s.planner, { sent: s.sent.plan, first: s.turns === 0, previousAnswer: s.lastAnswer });
          sessions.done(s, id, { answered: true, results: trimResults(out.computed.results || []), answer: s.lastAnswer });
        } catch (e) {
          sessions.done(s, id, { answered: false });
          throw e;
        }
      });
    }
  } catch (e) {
    if (e.code === 'HALTED') throw e; // the user's stop ends the whole run, it is not this task's failure
    out.error = e.message;
    log.error?.(`[joya] #${id} task ${task.id} (${member}) failed: ${e.message}`);
  }
  out.ms = Date.now() - started;
  return out;
}
