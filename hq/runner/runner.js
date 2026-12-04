// One request, start to finish: context → plan (model) → compute (joya-hq) → write (model)
// → check the numbers → answer (joya-hq). Separate from index.js so tests can drive it with
// a fake model and a fake hub.
import { unverifiedNumbers } from './verify.js';
import { fillTotals, floorMoney } from '../lib/answerTables.js';
import { routeByRules, normalizeRoute } from '../lib/teamRouter.js';
import { roleAllowed, calcsFor, badgeOf, roleOf } from './team/roster.js';
import { advicePrompt, formatOpinion } from './team/advisor.js';
import { routerPrompt } from './team/router.js';

const GM_ROUTE = { role: 'gm', mode: 'data', depth: null, speciality: null, adviser: null, teams: ['management'], by: 'default' };

const MAX_RESULT_CHARS = 60_000;

// keep = rows per list when the result is big (60); a file answer that is not shown in the chat keeps only 10
function trimResults(results, keep = 60) {
  return results.map((r) => {
    // a calc that failed has no result (only `error`): nothing to trim — JSON.stringify(undefined) is undefined and
    // JSON.parse of that threw "Unexpected token u" and hid the calc's own error (owner 2026-12-04)
    if (r.result === undefined) return r;
    const s = JSON.stringify(r.result ?? null);
    if (s.length <= MAX_RESULT_CHARS && keep >= 60) return r;
    return { ...r, result: JSON.parse(JSON.stringify(r.result, (k, v) => (Array.isArray(v) && v.length > keep ? [...v.slice(0, keep), `… ${v.length - keep} more rows (all of them are in the file)`] : v))) };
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

// The earlier questions of the same chat, oldest first. withAnswers: the writer also gets their (cut) answers.
export function historyBlock(ctx, { withAnswers = false } = {}) {
  const list = Array.isArray(ctx.history) ? ctx.history : [];
  if (!list.length) return [];
  const items = list.map((h) => ({ question: h.question, askedAt: h.askedAt, calcs: h.calcs || [], ...(withAnswers ? { answer: h.answer || '' } : {}) }));
  return ['<history>', JSON.stringify(items), '</history>'];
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
  const { teamRules, history, chat, ...data } = ctx;
  return [
    'Plan the answer to this request. Reply with the JSON object only.',
    ...rulesBlock(ctx),
    ...(!live || live.first ? historyBlock(ctx) : []),
    // a live session: the answer the user got for the previous message (the planner did not see it)
    ...(live?.previousAnswer ? ['<previous_answer>', cut(live.previousAnswer), '</previous_answer>'] : []),
    ...scopeBlock(ctx),
    '<context>',
    contextJson(data, live?.sent),
    '</context>',
  ].join('\n');
}

export function writePrompt(ctx, computed, plan, live = null) {
  const parts = [
    `request.lang = ${ctx.request.lang}`,
    ...rulesBlock(ctx),
    ...(!live || live.first ? historyBlock(ctx, { withAnswers: true }) : []),
    '<request>',
    JSON.stringify({ question: ctx.request.question, contextKind: ctx.request.contextKind, today: ctx.today }),
    '</request>',
    ...scopeBlock(ctx),
    '<context>',
    contextJson({ locations: ctx.locations, roles: ctx.roles, shifts: ctx.shifts, object: ctx.object }, live?.sent),
    '</context>',
    '<results>',
    JSON.stringify(trimResults(computed.results || [], computed.file && !computed.file.show ? 10 : undefined)),
    '</results>',
  ];
  if (computed.proposal) parts.push('<proposal>', JSON.stringify({ type: computed.proposal.type, op: computed.proposal.op, rule: computed.proposal.rule, before: computed.proposal.before, preview: computed.proposal.preview, text: computed.proposal.text, note: computed.proposal.note, company: computed.proposal.company, ops: computed.proposal.ops }), '</proposal>');
  if (computed.proposalError) parts.push('<proposal_error>', JSON.stringify(computed.proposalError), '</proposal_error>');
  // a file answer: the sheet that was made (the chat shows its link under the answer) or why it was not
  if (computed.file) parts.push('<file>', JSON.stringify({ kind: computed.file.kind, name: computed.file.name, rows: computed.file.rows, tabs: computed.file.tabs, show: computed.file.show }), '</file>');
  if (computed.fileError) parts.push('<file_error>', JSON.stringify(computed.fileError), '</file_error>');
  if (plan.note) parts.push(`planner note: ${plan.note}`);
  parts.push('Write the answer now (plain text, with a table only as the rules say).');
  return parts.join('\n');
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
const accessOf = (ctx) => ({ role: ctx.user?.role ?? null, isAdmin: ctx.user?.role === 'CHAIN_ADMIN', payroll: !!ctx.user?.payroll, accounting: ctx.user?.role === 'CHAIN_ADMIN' || ctx.user?.role === 'ACCOUNTANT' });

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

/**
 * @param {object} p
 * @param {number} p.id
 * @param {object} p.hub      { get(path), post(path, body) } → parsed JSON
 * @param {object} p.planner  { call(prompt) → { text } } — one-time calls (the GM's, used when no team is given)
 * @param {object} p.writer   { call(prompt) → { text } }
 * @param {object} [p.sessions]  ChatSessions (session.js): the live sessions; without it every call is one-time
 * @param {string} [p.instructionsVersion]  stored with the answer (the team gives each member its own)
 * @param {object} [p.team]   the AI team (index.js): { models(role) → { planner, writer, version }, router, advisor(depth, role,
 *   speciality) → model, adviceAllowed(user) → boolean, log }; without it the GM answers everything (the runner test)
 */
export async function handle({ id, hub, planner, writer, sessions = null, log = console, instructionsVersion = null, team = null }) {
  const started = Date.now();
  const claimed = await hub.post(`/joya/ai/runner/${id}/claim`, {});
  if (!claimed?.claimed) return { skipped: true };
  try {
    const ctx = await hub.get(`/joya/ai/runner/${id}/context`);
    const { route, step } = await decideRoute(ctx, team);
    const steps = step ? [step] : [];
    let pl = planner;
    let wr = writer;
    let version = instructionsVersion;
    if (team) {
      const m = team.models(route.role);
      pl = m.planner;
      wr = m.writer;
      version = m.version ?? version;
    }
    const base = { id, ctx, hub, log, instructionsVersion: version, started, team, route, steps };
    if (!sessions || !ctx.chat?.key) return await answerOne({ ...base, planner: pl, writer: wr });
    // the questions of one chat go one after the other through its live session — one session per chat AND member
    const chat = { ...ctx.chat, key: `${ctx.chat.key}:${route.role}`, role: route.role };
    return await sessions.run(chat.key, async () => {
      const s = sessions.open(chat, id);
      if (!s) return answerOne({ ...base, planner: pl, writer: wr });
      let out;
      try {
        out = await answerOne({ ...base, planner: s.planner, writer: s.writer, live: s });
      } finally {
        sessions.done(s, id, out?.answered ? { answered: true, results: out.results, answer: out.answer } : { answered: false });
      }
      return out;
    });
  } catch (e) {
    log.error?.(`[joya] #${id} failed: ${e.message}`);
    await hub.post(`/joya/ai/runner/${id}/answer`, { failed: true, error: e.message.slice(0, 500) }).catch(() => {});
    return { failed: true, error: e.message };
  }
}

const stepOf = (name, r, t0) => ({ step: name, model: r.model ?? null, costUsd: r.costUsd ?? 0, inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null, ms: Date.now() - t0 });

// live: the chat's live session ({ sent, turns, pastResults }) — the model already has the earlier questions
// route: the team member and the mode (decideRoute); steps: the model calls so far (the router's)
async function answerOne({ id, ctx, hub, planner, writer, live = null, log, instructionsVersion, started, team = null, route = GM_ROUTE, steps = [] }) {
  const lv = live ? { sent: live.sent.plan, first: live.turns === 0, previousAnswer: live.lastAnswer } : null;
  // the member's planner sees only the calcs of its own groups (lib/calcGroups.js)
  const rctx = { ...ctx, calculations: calcsFor(route.role, ctx.calculations || []) };
  let plan = cleanPlan({});
  let cost = 0;
  if (route.mode !== 'advice') {
    let t0 = Date.now();
    let p = await planner.call(planPrompt(rctx, lv));
    steps.push(stepOf('plan', p, t0));
    cost += p.costUsd ?? 0;
    let raw;
    try {
      raw = parseJsonObject(p.text);
    } catch (e) {
      // one retry with the error, then give up (a live session has the request already)
      const again = `Your previous reply was not valid JSON (${e.message}). Reply with the JSON object only.`;
      t0 = Date.now();
      p = await planner.call(live ? again : `${planPrompt(rctx)}\n\n${again}`);
      steps.push(stepOf('plan', p, t0));
      cost += p.costUsd ?? 0;
      raw = parseJsonObject(p.text);
    }
    plan = cleanPlan(raw);
  }
  // a pure explanation plans nothing: compute still records the (empty) plan and returns the request's results shape
  const computed = await hub.post(`/joya/ai/runner/${id}/compute`, { calcs: plan.calcs, ops: plan.ops, whatIf: plan.whatIf, draft: plan.draft, rule: plan.rule, payments: plan.payments, file: plan.file });
  let text = '';
  let writerModel = null;
  if (route.mode !== 'advice') {
    const t0 = Date.now();
    const w = await writer.call(writePrompt(rctx, computed, plan, live ? { sent: live.sent.write, first: live.turns === 0 } : null));
    steps.push(stepOf('write', w, t0));
    cost += w.costUsd ?? 0;
    writerModel = w.model ?? null;
    text = String(w.text || '').trim();
  }
  // the expert's opinion (runner/team/advisor.js): on the data answer, or alone
  let opinion = null;
  if (route.mode !== 'data' && team?.advisor) {
    const depth = team.adviceAllowed?.(ctx) === false ? 'explain' : route.depth; // past the daily cap the opinion runs on the cheaper model
    const advRole = route.adviser || route.role; // the CPA writes the assessment on the analyst's data when the route says so
    const adv = team.advisor(depth, advRole, route.speciality);
    const t0 = Date.now();
    const a = await adv.call(advicePrompt({ ctx, scopeLine: scopeLine(ctx), results: computed.results || [], dataAnswer: text || null, route }));
    steps.push(stepOf('advice', a, t0));
    cost += a.costUsd ?? 0;
    opinion = formatOpinion(advRole, a.text, ctx.request.lang);
    if (depth !== route.depth) route = { ...route, depth, capped: true };
    text = text ? `${text}\n\n${opinion}` : opinion;
  }
  // money in whole ₪, cut down; table totals are recalculated by the system from the table's rows; missing numbers in a table are 0 (owner)
  const { text: answer, totals } = fillTotals(floorMoney(text));
  // in a live session the answer may also quote the results of the earlier questions of the conversation
  const unverified = unverifiedNumbers(answer, totals, computed.results, live?.pastResults ?? [], computed.proposal, ctx.request.question, ctx.today, ctx.object, ctx.shifts, ctx.locations);
  const teamMeta = { role: route.role, mode: route.mode, depth: route.depth, speciality: route.speciality, by: route.by, badge: badgeOf(route.role, route.speciality, ctx.request.lang), ...(route.adviser && opinion ? { adviser: route.adviser, adviserBadge: badgeOf(route.adviser, null, ctx.request.lang) } : {}), ...(route.wanted ? { wanted: route.wanted } : {}), ...(route.capped ? { capped: true } : {}) };
  await hub.post(`/joya/ai/runner/${id}/answer`, {
    answer,
    meta: { durationMs: Date.now() - started, model: writerModel, instructionsVersion, costUsd: cost, calcs: plan.calcs.map((c) => c.calc), teamRules: (ctx.teamRules || []).map((r) => r.id), unverifiedNumbers: unverified, plannerNote: plan.note, team: teamMeta, models: steps, ...(live ? { liveTurn: live.turns + 1 } : {}) },
  });
  log.info?.(`[joya] #${id} answered by ${route.role}/${route.mode} in ${Date.now() - started} ms (${plan.calcs.length} calcs${computed.proposal ? ', proposal' : ''}${opinion ? ', opinion' : ''}${unverified.length ? `, ${unverified.length} unverified numbers` : ''}${live ? `, live turn ${live.turns + 1}` : ''})`);
  return { answered: true, unverified, answer, results: trimResults(computed.results || []), route };
}
