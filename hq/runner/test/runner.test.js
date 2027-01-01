// The Joya runner with a fake model and a fake hub. Run: node joya/test/runner.test.js
import assert from 'assert/strict';
import { handle, parseJsonObject, historyBlock, planPrompt, writePrompt, cleanPlan, scopeLine, extractFileRequest, extractSignoff, cutLists, wantsRows, historyResultsBlock } from '../runner.js';
import { normalizeTriage } from '../team/ceo.js';
import { unverifiedNumbers } from '../verify.js';
import { ChatSessions } from '../session.js';
import { TriageModel } from '../model.js';
import fs from 'fs';
import os from 'os';
import path from 'path';

let passed = 0;
const t = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}\n${e.stack}`);
    process.exitCode = 1;
  }
};

function fakeHub({ results = [], proposal = null } = {}) {
  const calls = [];
  return {
    calls,
    async get(p) {
      calls.push(['GET', p]);
      return { request: { id: 7, question: 'כמה מכרנו בשבוע שעבר?', lang: 'he', contextKind: 'GENERAL' }, today: '2026-10-12', locations: [{ id: 1, name: 'A' }], shifts: [], roles: [], calculations: [], object: null };
    },
    async post(p, body) {
      calls.push(['POST', p, body]);
      if (p.endsWith('/claim')) return { claimed: true };
      if (p.endsWith('/compute')) return { results, proposal, proposalError: null };
      return { ok: true };
    },
  };
}
const model = (text) => ({ calls: [], async call(prompt) { this.calls.push(prompt); return { text: typeof text === 'function' ? text(prompt) : text, model: 'fake' }; } });

console.log('joya runner');
await t('plan → compute → write → answer, numbers checked', async () => {
  const hub = fakeHub({ results: [{ calc: 'sales_summary', params: {}, result: { period: { from: '2026-10-05', to: '2026-10-11' }, source: 'joya_sales_checks', locations: [{ current: { revenue: 48210.5, checks: 812 } }] } }] });
  const planner = model('{"calcs":[{"calc":"sales_summary","params":{"from":"2026-10-05","to":"2026-10-11"}}],"ops":null,"whatIf":null,"draft":null,"note":"sales"}');
  const writer = model('בשבוע 5–11.10 ההכנסות היו ₪48,211 מתוך 812 חשבונות (קופת Bikum). צפי: 99,999.');
  const out = await handle({ id: 7, hub, planner, writer, log: {} });
  assert.equal(out.answered, true);
  const compute = hub.calls.find((c) => c[1].endsWith('/compute'));
  assert.equal(compute[2].calcs[0].calc, 'sales_summary');
  const ans = hub.calls.find((c) => c[1].endsWith('/answer'));
  assert.deepEqual(ans[2].meta.unverifiedNumbers, ['99,999']);
  assert.ok(writer.calls[0].includes('<results>'));
  assert.ok(planner.calls[0].includes('<context>'));
});
await t('a reply that is not JSON is retried once, then the request fails cleanly', async () => {
  const hub = fakeHub();
  const planner = model('sorry, I cannot');
  const out = await handle({ id: 7, hub, planner, writer: model('x'), log: {} });
  assert.equal(out.failed, true);
  assert.equal(planner.calls.length, 2);
  const ans = hub.calls.find((c) => c[1].endsWith('/answer'));
  assert.equal(ans[2].failed, true);
});
await t('a request another runner took is skipped', async () => {
  const hub = fakeHub();
  hub.post = async (p) => (p.endsWith('/claim') ? { claimed: false } : assert.fail('must not continue'));
  const out = await handle({ id: 7, hub, planner: model('{}'), writer: model('x'), log: {} });
  assert.equal(out.skipped, true);
});
await t('ops and what-if go to the hub only as proposals', async () => {
  const hub = fakeHub({ proposal: { type: 'STAFFING_OPS', preview: [] } });
  const planner = model('{"calcs":[],"ops":[{"op":"add","date":"2026-10-15","shiftCode":"morning","roleCode":"waiter","headcount":1,"start":"12:00"}],"whatIf":null}');
  await handle({ id: 7, hub, planner, writer: model('הוספת מלצר ממתינה לאישור שלך.'), log: {} });
  const compute = hub.calls.find((c) => c[1].endsWith('/compute'));
  assert.equal(compute[2].ops[0].roleCode, 'waiter');
  assert.ok(!hub.calls.some((c) => /apply/.test(c[1])), 'the runner never applies');
});

await t('a broken calcs list does not fail the request', async () => {
  const hub = fakeHub();
  const planner = model('{"calcs":[null,{"params":{}},{"calc":"sales_daily","params":{}}],"ops":"no"}');
  const out = await handle({ id: 7, hub, planner, writer: model('ok'), log: {} });
  assert.equal(out.answered, true);
  const compute = hub.calls.find((c) => c[1].endsWith('/compute'));
  assert.deepEqual(compute[2].calcs, [{ calc: 'sales_daily', params: {} }]);
  assert.equal(compute[2].ops, null);
});
await t('the prompt version and the cost of every model call are stored', async () => {
  const hub = fakeHub();
  let n = 0;
  const planner = { async call() { n++; return { text: n === 1 ? 'not json' : '{"calcs":[]}', costUsd: 0.01 }; } };
  const writer = { async call() { return { text: 'ok', costUsd: 0.02, model: 'fake' }; } };
  await handle({ id: 7, hub, planner, writer, log: {}, instructionsVersion: 'joya-hq-1+abcd1234' });
  const meta = hub.calls.find((c) => c[1].endsWith('/answer'))[2].meta;
  assert.equal(meta.instructionsVersion, 'joya-hq-1+abcd1234');
  assert.equal(Math.round(meta.costUsd * 100), 4);
});

await t('team rules go to both prompts as their own block, not inside <context>; a rule change goes to compute', async () => {
  const hub = fakeHub({ proposal: { type: 'TEAM_RULE', op: 'add', rule: { text: 'מלצר חדש = פחות מחודש', area: 'MANPOWER' } } });
  const get = hub.get;
  hub.get = async (p) => ({ ...(await get(p)), teamRules: [{ id: 3, text: 'שבוע מתחיל ביום ראשון', area: null }] });
  const planner = model('{"calcs":[],"rule":{"op":"add","text":"מלצר חדש = פחות מחודש","area":"MANPOWER"}}');
  const writer = model('כלל חדש ממתין לאישור.');
  await handle({ id: 7, hub, planner, writer, log: {} });
  for (const prompt of [planner.calls[0], writer.calls[0]]) assert.ok(prompt.includes('<team_rules>\n3. [ALL] שבוע מתחיל ביום ראשון\n</team_rules>'));
  assert.ok(!planner.calls[0].split('<context>')[1].includes('teamRules'));
  assert.ok(writer.calls[0].includes('"type":"TEAM_RULE"'));
  assert.deepEqual(hub.calls.find((c) => c[1].endsWith('/compute'))[2].rule, { op: 'add', text: 'מלצר חדש = פחות מחודש', area: 'MANPOWER' });
  assert.deepEqual(hub.calls.find((c) => c[1].endsWith('/answer'))[2].meta.teamRules, [3]);
});
await t('no team rules → no block; a bad rule value is dropped', async () => {
  const hub = fakeHub();
  const planner = model('{"calcs":[],"rule":["x"]}');
  await handle({ id: 7, hub, planner, writer: model('ok'), log: {} });
  assert.ok(!planner.calls[0].includes('<team_rules>'));
  assert.equal(hub.calls.find((c) => c[1].endsWith('/compute'))[2].rule, null);
});

await t('a table total is recalculated by the system and is not flagged as unverified', async () => {
  const hub = fakeHub({ results: [{ calc: 'labor_summary', params: {}, result: { rows: [{ h: 10 }, { h: 32.5 }] } }] });
  const writer = model('שעות:\n| עובד | שעות |\n|---|---|\n| א | 10 |\n| ב | 32.5 |\n| ג | — |\n| סה"כ | 40 |');
  await handle({ id: 7, hub, planner: model('{"calcs":[]}'), writer, log: {} });
  const ans = hub.calls.find((c) => c[1].endsWith('/answer'))[2];
  assert.ok(ans.answer.includes('| ג | 0 |') && ans.answer.includes('| סה"כ | 42.5 |'));
  assert.deepEqual(ans.meta.unverifiedNumbers, []);
});

await t('chat history: in both prompts outside the context, oldest first; answers only for the writer', () => {
  const ctx = {
    request: { question: 'ובשנה שעברה?', lang: 'he', contextKind: 'AREA' },
    today: '2026-11-04',
    history: [
      { question: 'מה ההכנסות של רעננה בספטמבר?', askedAt: '2026-11-04T08:00:00', calcs: [{ calc: 'sales_summary', params: { locationIds: ['r'] } }], answer: 'א' },
      { question: 'ובאוקטובר?', askedAt: '2026-11-04T08:05:00', calcs: [], answer: 'ב' },
    ],
  };
  assert.deepEqual(historyBlock({}), []);
  const plan = planPrompt(ctx);
  assert.ok(plan.indexOf('<history>') < plan.indexOf('<context>'));
  assert.ok(!plan.split('<context>')[1].includes('"history"'));
  assert.ok(plan.indexOf('ספטמבר') < plan.indexOf('ובאוקטובר'));
  assert.ok(!plan.includes('"answer"'));
  assert.ok(writePrompt(ctx, { results: [] }, {}).includes('"answer":"ב"'));
});

console.log('number check');
await t('the picker choice is a <scope> sentence in both prompts: the restaurant or company by name, or "all"', () => {
  const locations = [{ id: 'r', name: 'פסטה לינה רעננה', company: 'פסטה לינה' }, { id: 'h', name: 'פסטה לינה הרצליה', company: 'פסטה לינה' }];
  const base = { question: 'כמה מכרנו?', lang: 'he', contextKind: 'GENERAL' };
  const loc = { request: { ...base, scope: { kind: 'LOCATION', location: 'פסטה לינה רעננה', locationIds: ['r'], company: 'פסטה לינה' } }, today: '2026-11-23', locations };
  assert.match(scopeLine(loc), /restaurant "פסטה לינה רעננה" \(company "פסטה לינה"\)/);
  assert.match(scopeLine(loc), /unless the question itself names another/);
  const plan = planPrompt(loc);
  assert.ok(plan.indexOf('<scope>') < plan.indexOf('<context>'), 'the scope comes before the context');
  assert.ok(writePrompt(loc, { results: [] }, {}).includes('<scope>\nThe user asked this with the restaurant "פסטה לינה רעננה"'));
  const co = { request: { ...base, scope: { kind: 'COMPANY', company: 'פסטה לינה', companyKey: 'pl', locationIds: ['r', 'h'] } }, today: '2026-11-23', locations };
  assert.match(scopeLine(co), /company "פסטה לינה"/);
  assert.ok(scopeLine(co).includes('פסטה לינה רעננה, פסטה לינה הרצליה'), 'the restaurants by name');
  // a scope without the name (an older stored request): the name comes from context.locations
  assert.match(scopeLine({ request: { ...base, scope: { kind: 'LOCATION', locationIds: ['h'] } }, locations }), /restaurant "פסטה לינה הרצליה"/);
  assert.match(scopeLine({ request: base, locations }), /No restaurant or company is chosen/);
  assert.match(scopeLine({}), /No restaurant or company is chosen/);
});

await t('rounded, thousands and percentages match; invented ones do not', () => {
  const r = { a: 48210.46, b: 0.123, c: 812, d: '2026-10-05', e: 12345 };
  assert.deepEqual(unverifiedNumbers('48,210 · 48,210.46 · 12.3% · 812 · 5.10.2026 · 12.3K', r), []);
  assert.deepEqual(unverifiedNumbers('813 and 3 and 1', r), ['813', '3']);
});
await t('a shown calculation is checked: known inputs and a right result pass, a wrong result or an unknown input do not', () => {
  const r = { total: 20000, a: 15200, b: 12000, base: 2500 };
  assert.deepEqual(unverifiedNumbers('4,000 ₪ (= 20,000 ÷ 5)', r), []);
  assert.deepEqual(unverifiedNumbers('+3,200 ₪ (= 15,200 − 12,000)', r), []);
  assert.deepEqual(unverifiedNumbers('12.5% (= 2,500 ÷ 20,000)', r), []);
  assert.deepEqual(unverifiedNumbers('3,400 ₪ (= 17% × 20,000)', r, '17%'), []);
  assert.deepEqual(unverifiedNumbers('5,000 ₪ (= 20,000 ÷ 5)', r), ['5,000']);
  assert.deepEqual(unverifiedNumbers('4,000 ₪ (= 20,000 ÷ 5) and 3,000 ₪ (= 9,000 ÷ 3)', r), ['3,000', '9,000']);
});
await t('JSON is found inside extra text', () => {
  assert.deepEqual(parseJsonObject('Here: {"calcs":[]} done'), { calcs: [] });
});

await t('the plan keeps the payment ops (objects only) and sends them to compute', async () => {
  const plan = cleanPlan({ calcs: [], payments: [{ op: 'add', payee: 'אבי כהן', amount: 5000, dueDate: '2026-11-15' }, null, 'x'], note: 'pay' });
  assert.deepEqual(plan.payments, [{ op: 'add', payee: 'אבי כהן', amount: 5000, dueDate: '2026-11-15' }]);
  assert.equal(cleanPlan({ calcs: [] }).payments, null);
  const hub = fakeHub({ proposal: { type: 'PAYMENT_OPS', company: 'פסטה לינה', ops: [{ op: 'add', payee: 'אבי כהן', amount: 5000, dueKind: 'DATE', dueDate: '2026-11-15' }], preview: [{ op: 'add', text: 'תשלום חדש · אבי כהן · 5,000 ₪ · 15.11.2026' }] } });
  const planner = model('{"calcs":[],"payments":[{"op":"add","payee":"אבי כהן","amount":5000,"dueDate":"2026-11-15"}],"note":"pay"}');
  const writer = model('התשלום לאבי כהן, 5,000 ₪ ב-15.11.2026, מחכה לאישור (החלה).');
  const out = await handle({ id: 7, hub, planner, writer, log: {} });
  assert.equal(out.answered, true);
  const compute = hub.calls.find((c) => c[1].endsWith('/compute'));
  assert.deepEqual(compute[2].payments, [{ op: 'add', payee: 'אבי כהן', amount: 5000, dueDate: '2026-11-15' }]);
  assert.ok(writer.calls[0].includes('<proposal>') && writer.calls[0].includes('PAYMENT_OPS'));
  assert.deepEqual(out.unverified, []); // the amount and the date are in the proposal preview
});

// live sessions (session.js) with fake live models
function liveHub(state) {
  const calls = [];
  return {
    calls,
    async get(p) {
      const id = Number(p.split('/')[4]);
      return { request: { id, question: `q${id}`, lang: 'he', contextKind: 'AREA' }, today: '2026-11-08', locations: [{ id: 1, name: 'A' }], shifts: [], roles: [], calculations: [{ name: 'trial_balance' }], object: null, history: state.history || [], chat: { key: 'u:AREA:5:-', priorIds: [...state.answered].reverse() } };
    },
    async post(p, body) {
      calls.push(['POST', p, body]);
      if (p.endsWith('/claim')) return { claimed: true };
      if (p.endsWith('/compute')) return { results: [{ calc: 'trial_balance', params: {}, result: { debit: state.debit ?? 298000 } }], proposal: null };
      if (p.endsWith('/answer') && !body.failed) state.answered.push(Number(p.split('/')[4]));
      return { ok: true };
    },
  };
}
function livePool() {
  const made = [];
  const pool = new ChatSessions({
    maxSessions: 2,
    withWriter: false, // the CEO flow (2026-12-05): a live session is the member's planner alone
    makeModel: (role) => {
      const m = { role, alive: true, contextTokens: 0, calls: [], close() { this.alive = false; }, async call(prompt) { this.calls.push(prompt); return { text: role === 'plan' ? '{"calcs":[{"calc":"trial_balance","params":{}}]}' : 'חובה 298,000' }; } };
      made.push(m);
      return m;
    },
  });
  return { pool, made };
}
await t('live session: the second question goes to the same processes, with only the changed context', async () => {
  const state = { answered: [], history: [{ question: 'old', calcs: [] }] };
  const hub = liveHub(state);
  const { pool, made } = livePool();
  await handle({ id: 10, hub, planner: model('x'), writer: model('חובה 298,000'), sessions: pool, log: {} });
  await handle({ id: 11, hub, planner: model('x'), writer: model('חובה 298,000'), sessions: pool, log: {} });
  assert.equal(made.length, 1); // one live planner; the Writer is a one-time call
  const [planner] = made;
  assert.equal(planner.calls.length, 2);
  assert.ok(planner.calls[0].includes('<history>') && planner.calls[0].includes('trial_balance'));
  assert.ok(!planner.calls[1].includes('<history>'));
  assert.ok(planner.calls[1].includes('"sameAsBefore"') && !planner.calls[1].includes('"calculations":['));
  assert.ok(planner.calls[1].includes('q11'));
  assert.ok(planner.calls[1].includes('<previous_answer>') && planner.calls[1].includes('298,000'));
  assert.deepEqual(state.answered, [10, 11]);
});
await t('live session: a number of an earlier result of the conversation is known', async () => {
  const state = { answered: [] };
  const hub = liveHub(state);
  const { pool } = livePool();
  await handle({ id: 20, hub, planner: model('x'), writer: model('חובה 298,000'), sessions: pool, log: {} });
  state.debit = 5; // the second question's results no longer have 298,000
  const out = await handle({ id: 21, hub, planner: model('x'), writer: model('חובה 298,000'), sessions: pool, log: {} });
  assert.deepEqual(out.unverified, []);
});
await t('live session: a deleted or re-asked question starts a new session', async () => {
  const state = { answered: [] };
  const hub = liveHub(state);
  const { pool, made } = livePool();
  await handle({ id: 30, hub, planner: model('x'), writer: model('x'), sessions: pool, log: {} });
  await handle({ id: 31, hub, planner: model('x'), writer: model('x'), sessions: pool, log: {} });
  state.answered = [30]; // 31 deleted
  await handle({ id: 32, hub, planner: model('x'), writer: model('x'), sessions: pool, log: {} });
  assert.equal(made.length, 2);
  assert.equal(made[0].alive, false);
  assert.ok(made[1].calls[0].includes('"calculations":[')); // the new session gets the full context
});
await t('live session pool: idle sessions close, the oldest idle one makes room', async () => {
  let now = 0;
  const made = [];
  const pool = new ChatSessions({ maxSessions: 2, idleMs: 1000, now: () => now, makeModel: () => (made.push({ alive: true, contextTokens: 0, close() { this.alive = false; } }), made.at(-1)) });
  const a = pool.open({ key: 'a', priorIds: [] }, 1);
  pool.done(a, 1, { answered: true });
  now = 10;
  const b = pool.open({ key: 'b', priorIds: [] }, 2);
  pool.done(b, 2, { answered: true });
  pool.open({ key: 'c', priorIds: [] }, 3); // full → a (oldest idle) closes
  assert.equal(pool.sessions.has('a'), false);
  assert.equal(made[0].alive, false);
  now = 5000;
  pool.sweep(); // b is idle → closed; c is busy → kept
  assert.deepEqual([...pool.sessions.keys()], ['c']);
});
await t('live session: a failed request closes the session', async () => {
  const state = { answered: [] };
  const hub = liveHub(state);
  const pool = new ChatSessions({ makeModel: () => ({ alive: true, contextTokens: 0, close() { this.alive = false; }, async call() { throw new Error('boom'); } }) });
  const out = await handle({ id: 40, hub, planner: model('x'), writer: model('x'), sessions: pool, log: {} });
  assert.equal(out.failed, true);
  assert.equal(pool.sessions.size, 0);
});


// ---------------------------------------------------------------- the AI team (runner/team, 2026-12-03)
console.log('the AI team');
function teamHub({ question, area = null, user = { role: 'CHAIN_ADMIN', payroll: true }, history = [], results = [], request = {}, file = { file: { kind: 'sheet', url: 'https://docs.google.com/x', name: 'n', rows: 312, tabs: [{ name: 'rows', rows: 312 }] } }, planFile = null, haltAt = null } = {}) {
  const calls = [];
  return {
    calls,
    async get() {
      return {
        request: { id: 7, question, lang: 'he', contextKind: area ? 'AREA' : 'GENERAL', ...(area ? { area } : {}), ...request },
        user,
        today: '2026-12-03',
        locations: [{ id: 1, name: 'A' }],
        shifts: [],
        roles: [],
        calculations: [
          { name: 'employees', group: 'manpower', params: {}, about: 'e' },
          { name: 'pnl', group: 'finance', params: {}, about: 'p' },
          { name: 'legal_case', group: 'legal', params: {}, about: 'l' },
          { name: 'team_rules', group: 'general', params: {}, about: 't' },
        ],
        history,
        object: null,
      };
    },
    async post(p, body) {
      calls.push(['POST', p, body]);
      if (p.endsWith('/claim')) return { claimed: true };
      if (p.endsWith('/compute')) return { results, proposal: null, ...(planFile ? { file: planFile } : {}) };
      if (p.endsWith('/file')) return file;
      if (p.endsWith('/progress')) return { halt: haltAt != null && body.stage === haltAt };
      if (p.endsWith('/document')) return { id: 'DOC1', url: 'https://docs.google.com/document/d/DOC1', name: body.title, title: body.title, version: 1 };
      return { ok: true };
    },
  };
}
function fakeTeam({ planText = '{"calcs":[]}', writeText = 'תשובה', adviceText = 'חוות דעת', routeText = null, ceoText = null, mergeText = '{"drop":[],"next":[],"note":null}', allowed = true, draftText = null } = {}) {
  const made = {};
  const mk = (name, text) => ({ name, calls: [], async call(prompt) { this.calls.push(prompt); return { text: typeof text === 'function' ? text(prompt) : text, costUsd: 0.01, model: name, inputTokens: 10, outputTokens: 5 }; } });
  return {
    made,
    models(role) {
      made[role] ??= { planner: mk(`plan-${role}`, planText), writer: mk(`write-${role}`, writeText), version: `v-${role}` };
      return made[role];
    },
    // the CEO (the CEO flow, 2026-12-05): the same model answers the triage and the merge
    ceo: ceoText ? () => (made.ceo ??= mk('ceo', (prompt) => (prompt.startsWith('Round') ? (typeof mergeText === 'function' ? mergeText(prompt) : mergeText) : ceoText))) : null,
    writerFor(members, { fast = false } = {}) {
      const k = `${fast ? 'fast-' : ''}writer-${[...new Set(members)].sort().join('+')}`;
      made[k] ??= Object.assign(mk(k, writeText), { version: 'w-1' });
      return made[k];
    },
    router: routeText ? mk('haiku', routeText) : null,
    advisor(depth, role, spec) {
      const k = `advice-${depth}-${role}${spec ? `-${spec}` : ''}`;
      made[k] ??= mk(k, adviceText);
      return made[k];
    },
    adviceAllowed: () => allowed,
    // the legal writer's document step (2026-12-05)
    drafter: draftText ? () => (made.draft ??= mk('draft-drafter', draftText)) : undefined,
    log: {},
  };
}
const answerPosted = (hub) => hub.calls.find(([, p]) => p.endsWith('/answer'))[2];

await t('team: a manpower question goes to the payroll member — its own prompts, only its calcs, meta.team and meta.models', async () => {
  const hub = teamHub({ question: 'כמה עובדים פעילים יש ברעננה', area: 'STOCK' });
  const team = fakeTeam({ planText: '{"calcs":[{"calc":"employees","params":{}}]}' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'payroll');
  assert.ok(team.made.payroll && !team.made.gm);
  const plan = team.made.payroll.planner.calls[0];
  assert.ok(plan.includes('"employees"') && plan.includes('"team_rules"') && !plan.includes('"pnl"') && !plan.includes('"legal_case"'));
  const a = answerPosted(hub);
  assert.equal(a.meta.team.role, 'payroll');
  assert.equal(a.meta.team.mode, 'data');
  assert.equal(a.meta.team.badge, 'חשב/ת שכר');
  assert.equal(a.meta.instructionsVersion, 'v-payroll');
  assert.deepEqual(a.meta.models.map((m) => m.step), ['plan', 'write']);
  assert.equal(a.meta.costUsd, 0.02);
  assert.equal(a.answer, 'תשובה');
});

await t('team: an explanation runs the advisor alone (no planner, no writer) and gets the title and the closing line', async () => {
  const hub = teamHub({ question: 'מה זה טופס 101' });
  const team = fakeTeam({ adviceText: 'טופס 101 הוא כרטיס עובד.' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(!team.made.payroll.planner.calls.length && !team.made.payroll.writer.calls.length);
  const adv = team.made['advice-explain-payroll'];
  assert.equal(adv.calls.length, 1);
  assert.ok(adv.calls[0].includes('EXPLANATION') && adv.calls[0].includes('no data step'));
  const compute = hub.calls.find(([, p]) => p.endsWith('/compute'))[2];
  assert.deepEqual(compute.calcs, []);
  const a = answerPosted(hub);
  assert.ok(a.answer.startsWith('הערכת חשב/ת השכר:\nטופס 101 הוא כרטיס עובד.\n') && a.answer.includes('אינה תחליף'));
  assert.equal(a.meta.team.mode, 'advice');
  assert.equal(a.meta.team.depth, 'explain');
  assert.deepEqual(a.meta.models.map((m) => m.step), ['advice']);
});

await t('team: an assessment = the data answer, then the opinion on it (results and the data answer in the prompt); numbers checked over the whole text', async () => {
  const hub = teamHub({ question: 'האם מגיע לסוחייב פיצויים ומה הסכום?', results: [{ calc: 'employees', params: {}, result: { wage: 6500 } }] });
  const team = fakeTeam({ planText: '{"calcs":[{"calc":"employees","params":{}}]}', writeText: 'השכר 6,500 ₪.', adviceText: 'מגיע לו 13,000 ₪ (= 2 × 6,500) — ואולי 9,999.' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const adv = team.made['advice-assess-payroll'];
  assert.ok(adv.calls[0].includes('ASSESSMENT') && adv.calls[0].includes('<results>') && adv.calls[0].includes('"wage":6500') && adv.calls[0].includes('written by the Writer after'));
  const a = answerPosted(hub);
  assert.ok(a.answer.startsWith('השכר 6,500 ₪.\n\nהערכת חשב/ת השכר:'), a.answer);
  assert.deepEqual(a.meta.models.map((m) => m.step), ['plan', 'advice', 'write']);
  assert.ok(team.made['writer-payroll'].calls[0].includes('<tasks>') && team.made['writer-payroll'].calls[0].includes('"opinion"'));
  assert.ok(out.unverified.includes('9,999') && !out.unverified.includes('13,000'));
});

await t('team: past the daily cap the opinion runs on the explain model and meta says capped', async () => {
  const hub = teamHub({ question: 'מה הסיכון אם לא נשלם מע"מ בזמן?' });
  const team = fakeTeam({ allowed: false });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(team.made['advice-explain-cpa'] && !team.made['advice-assess-cpa']);
  assert.equal(answerPosted(hub).meta.team.capped, true);
});

await t('team: a member the user may not ask → the GM answers (data only) and meta names who it was for', async () => {
  const hub = teamHub({ question: 'מה הסיפור עם בלודמן בתיק?', user: { role: 'LOCATION_MANAGER', payroll: true } });
  const team = fakeTeam();
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'gm');
  assert.equal(out.route.wanted, 'lawyer');
  assert.ok(team.made.gm.planner.calls[0].includes('"legal_case"')); // the GM sees every calc the user may run (the hub filtered them already)
  assert.equal(answerPosted(hub).meta.team.wanted, 'lawyer');
});

await t('team: no rule applies → the model router decides; a bad answer → the GM', async () => {
  const hub = teamHub({ question: 'תן לי את זה בטבלה' });
  const team = fakeTeam({ routeText: '{"role":"bookkeeper","mode":"data"}' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'bookkeeper');
  assert.equal(out.route.by, 'model');
  assert.ok(team.router.calls[0].includes('"question":"תן לי את זה בטבלה"'));
  assert.deepEqual(answerPosted(hub).meta.models.map((m) => m.step), ['route', 'plan', 'write']);
  const hub2 = teamHub({ question: 'תן לי את זה בטבלה' });
  const team2 = fakeTeam({ routeText: 'not json at all' });
  const out2 = await handle({ id: 7, hub: hub2, planner: model('x'), writer: model('x'), log: {}, team: team2 });
  assert.equal(out2.route.role, 'gm');
});

await t('team: a follow-up with no domain word keeps the member of the chat\'s last answer', async () => {
  const hub = teamHub({ question: 'ובאוקטובר', area: 'MANPOWER', history: [{ question: 'שקלפ', calcs: [], role: 'bookkeeper' }] });
  const team = fakeTeam();
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'bookkeeper');
  assert.equal(out.route.by, 'follow-up');
});

await t('team: live sessions are per chat AND member (the key carries the role, the models get it)', async () => {
  const state = { answered: [] };
  const hub = liveHub(state);
  const roles = [];
  const pool = new ChatSessions({
    maxSessions: 4,
    makeModel: (kind, role) => {
      roles.push(`${kind}:${role}`);
      return { alive: true, contextTokens: 0, calls: [], close() { this.alive = false; }, async call(prompt) { this.calls.push(prompt); return { text: kind === 'plan' ? '{"calcs":[]}' : 'ok' }; } };
    },
  });
  const team = fakeTeam();
  await handle({ id: 50, hub, planner: model('x'), writer: model('x'), sessions: pool, log: {}, team });
  assert.deepEqual(roles, ['plan:gm', 'write:gm']); // "q50" has no domain word, the hub's chat has no area → the router is null → the GM (this pool still makes a writer)
  assert.ok(pool.sessions.has('u:AREA:5:-:gm'));
});


// ---------------------------------------------------------------- the CEO flow (owner 2026-12-05)
console.log('the CEO flow');
const stepsOf = (hub) => answerPosted(hub).meta.models.map((m) => m.step);

await t('CEO: a clarification goes back to the user at once — no task, no compute, meta.team.mode clarify', async () => {
  const hub = teamHub({ question: 'כמה שילמנו לו?' });
  const team = fakeTeam({ ceoText: '{"clarify":"למי הכוונה — לאיזה ספק או עובד?","tasks":[],"note":null}' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.clarify, 'למי הכוונה — לאיזה ספק או עובד?');
  assert.ok(!hub.calls.some(([, p]) => p.endsWith('/compute')));
  const a = answerPosted(hub);
  assert.equal(a.answer, 'למי הכוונה — לאיזה ספק או עובד?');
  assert.deepEqual([a.meta.team.role, a.meta.team.mode, a.meta.team.by], ['ceo', 'clarify', 'ceo']);
  assert.deepEqual(stepsOf(hub), ['ceo']);
  assert.ok(team.made.ceo.calls[0].includes('<request>') && team.made.ceo.calls[0].includes('The word rules suggest the member "gm"'));
});

await t('CEO: never two clarifications in a row — after its own clarification the CEO\'s tasks (or the word rules) answer', async () => {
  const hub = teamHub({ question: 'ספק', history: [{ question: 'כמה שילמנו לו?', calcs: [], role: 'ceo', answer: 'למי הכוונה?' }] });
  const team = fakeTeam({ ceoText: '{"clarify":"עדיין לא ברור","tasks":[]}' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  assert.equal(out.clarify, undefined);
  assert.equal(out.route.role, 'bookkeeper'); // the word rules' task
  assert.equal(answerPosted(hub).meta.team.afterClarify, true);
});

await t('CEO: two tasks run in parallel, the computes are kept together (merge), the CEO merges, the Writer gets every task and the tagged results', async () => {
  const hub = teamHub({ question: 'מה עלות השכר מול המכירות בנובמבר והאם זה סביר מבחינת מס?', results: [{ calc: 'employees', params: { from: '2026-11-01' }, result: { wage: 6500 } }] });
  const ceoText = '{"clarify":null,"tasks":[{"id":1,"member":"analyst","task":"עלות שכר מול מכירות נובמבר 2026, כל הסניפים","mode":"data"},{"id":2,"member":"cpa","task":"האם היחס סביר מבחינת מס","mode":"both","depth":"assess"}],"note":"להתחיל ביחס"}';
  const team = fakeTeam({ ceoText, mergeText: '{"drop":[],"next":[],"note":"לציין שהספרים לא מלאים"}', planText: '{"calcs":[{"calc":"employees","params":{"from":"2026-11-01"}}]}', writeText: 'היחס 34%.', adviceText: 'סביר.' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  const computes = hub.calls.filter(([, p]) => p.endsWith('/compute')).map((c) => c[2].merge);
  assert.deepEqual(computes, [false, true]);
  const steps = stepsOf(hub);
  assert.deepEqual([steps[0], steps.at(-2), steps.at(-1)], ['ceo', 'merge', 'write']);
  assert.deepEqual(steps.filter((s) => s === 'plan').length, 2);
  assert.ok(steps.includes('advice'));
  // the planners got their TASK as the question and the user's words in <task>
  assert.ok(team.made.analyst.planner.calls[0].includes('עלות שכר מול מכירות נובמבר 2026') && team.made.analyst.planner.calls[0].includes('<task>'));
  const w = team.made['writer-analyst+cpa'];
  assert.ok(w.calls[0].includes('<tasks>') && w.calls[0].includes('"member":"analyst"') && w.calls[0].includes('"member":"cpa"'));
  assert.ok(w.calls[0].includes('<ceo_note>') && w.calls[0].includes('להתחיל ביחס') && w.calls[0].includes('לציין שהספרים לא מלאים'));
  assert.ok(w.calls[0].includes('"task":1')); // results tagged with their task; the same calc of both tasks is kept once
  const a = answerPosted(hub);
  assert.deepEqual(a.meta.team.members, ['analyst', 'cpa']);
  assert.deepEqual([a.meta.team.role, a.meta.team.mode, a.meta.team.rounds], ['ceo', 'both', 1]);
  assert.equal(a.meta.team.badge, 'מנכ"ל עם אנליסט/ית, רו"ח');
  assert.ok(a.answer.startsWith('היחס 34%.') && a.answer.includes('הערכת רו"ח:\nסביר.'));
  assert.ok(team.made.ceo.calls[1].startsWith('Round 1') && team.made.ceo.calls[1].includes('<outcomes>'));
});

await t('CEO: the merge can drop a task and order a second round; a task that fails does not fail the answer', async () => {
  const hub = teamHub({ question: 'מה קרה החודש?' });
  let n = 0;
  const ceoText = '{"tasks":[{"id":1,"member":"analyst","task":"מכירות החודש","mode":"data"},{"id":2,"member":"bookkeeper","task":"תנועות בנק","mode":"data"}]}';
  const team = fakeTeam({ ceoText, mergeText: (p) => (p.startsWith('Round 1') ? '{"drop":[2],"next":[{"member":"payroll","task":"שעות עבודה החודש","mode":"data"}],"note":"בלי הבנק"}' : '{"drop":[],"next":[]}'), planText: () => (++n === 2 ? 'not json' : '{"calcs":[]}') });
  team.ceo = () => (team.made.ceo ??= { calls: [], async call(prompt) { this.calls.push(prompt); return { text: prompt.startsWith('Round') ? team.mergeText?.(prompt) ?? '{"drop":[2],"next":[{"member":"payroll","task":"שעות עבודה החודש","mode":"data"}],"note":"בלי הבנק"}' : ceoText, costUsd: 0.01, model: 'ceo' }; } });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  const a = answerPosted(hub);
  assert.equal(a.meta.team.rounds, 2);
  assert.deepEqual(a.meta.team.members, ['analyst', 'payroll']); // the bookkeeper's task was dropped
  assert.ok(a.meta.team.failedTasks == null || Array.isArray(a.meta.team.failedTasks));
  assert.equal(stepsOf(hub).filter((s) => s === 'merge').length, 1); // the last round is not merged (nothing after it)
  assert.ok(team.made['writer-analyst+payroll'].calls[0].includes('בלי הבנק'));
});

await t('CEO: a request type and a tool — the planner gets the type\'s hint, the answer carries the tool link, unknown ids and paths are dropped', async () => {
  const hub = teamHub({ question: 'דוח התאמת בנקים לשנת 2026' });
  const team = { fastPath: false, ...fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"bookkeeper","task":"דוח התאמת בנק מפורט 2026","type":"bank-recon","mode":"data"}],"tool":"/accounting/bank-recon","note":"להוביל בסיכום הסעיפים"}' }) };
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const plan = team.made.bookkeeper.planner.calls[0];
  assert.ok(plan.includes('The CEO matched it to the request type "דוח התאמת בנק מפורט"'));
  const a = answerPosted(hub);
  assert.deepEqual(a.meta.team.tool, { path: '/accounting/bank-recon', label: 'דוח התאמת בנק מפורט' });
  assert.deepEqual(a.meta.team.types, ['bank-recon']);
  assert.ok(team.made['writer-bookkeeper'].calls[0].includes('A link to the tool "דוח התאמת בנק מפורט"'));
  const hub2 = teamHub({ question: 'x' });
  const team2 = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"analyst","task":"y","type":"no-such-type"}],"tool":"/evil"}' });
  await handle({ id: 7, hub: hub2, planner: model('x'), writer: model('x'), log: {}, team: team2 });
  const b = answerPosted(hub2);
  assert.equal(b.meta.team.tool, undefined);
  assert.equal(b.meta.team.types, undefined);
});

await t('CEO: a task whose planner never answers JSON fails alone; when every task fails the request fails cleanly', async () => {
  const hub = teamHub({ question: 'כמה מכרנו אתמול' });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"analyst","task":"מכירות אתמול","mode":"data"}]}', planText: 'no json here' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.failed, true);
  assert.equal(answerPosted(hub).failed, true);
});

await t('CEO: the CEO fails → the word rules make the one task and the answer still comes', async () => {
  const hub = teamHub({ question: 'כמה עובדים פעילים יש ברעננה' });
  const team = fakeTeam({ ceoText: 'garbage' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'payroll');
  assert.equal(out.route.by, 'rules'); // garbage from the CEO → the word rules' task
  assert.deepEqual(stepsOf(hub), ['ceo', 'plan', 'write']);
});

await t('the legal writer: the CEO gives it the task, its planner fetches the case, the draft step (Opus) writes the document, the hub saves it, the reply is the answer', async () => {
  const hub = teamHub({ question: 'תנסח תגובה לבית המשפט בתיק של בלודמן לעיכוב ההליכים', results: [{ calc: 'legal_case', params: { q: 'בלודמן' }, result: { found: 1, cases: [{ number: '1-2-3' }] } }] });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"drafter","task":"תנסח תגובה לעיכוב הליכים בתיק בלודמן","type":"legal-draft","mode":"data"}],"note":null}', planText: '{"calcs":[{"calc":"legal_case","params":{"q":"בלודמן","papers":"all"}}]}', draftText: JSON.stringify({ title: 'תגובה לעיכוב הליכים — 1-2-3', document: '# תגובה\n\n1. ' + 'המשיב מתכבד להגיש תגובה. '.repeat(6), reply: 'הטיוטה: שלושה נימוקים. להשלים: שם עו"ד.', missing: ['שם עו"ד'] }) });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  assert.equal(out.route.role, 'drafter');
  assert.ok(team.made.drafter.planner.calls[0].includes('"legal_case"'), 'the writer plans with the legal calcs');
  assert.ok(team.made.draft.calls[0].includes('<results>') && team.made.draft.calls[0].startsWith('Write the legal document'));
  const saved = hub.calls.find(([, p]) => p.endsWith('/document'));
  assert.equal(saved[2].title, 'תגובה לעיכוב הליכים — 1-2-3');
  assert.ok(saved[2].markdown.includes('טיוטה שהוכנה'), 'the notice is in the document');
  const ans = answerPosted(hub);
  assert.equal(ans.answer, 'הטיוטה: שלושה נימוקים. להשלים: שם עו"ד.');
  assert.equal(ans.meta.document.id, 'DOC1');
  assert.equal(ans.meta.team.mode, 'draft');
  assert.deepEqual(ans.meta.team.draft, { changed: true, missing: ['שם עו"ד'] });
  assert.ok(ans.meta.models.some((m) => m.step === 'draft' && m.member === 'drafter'));
  assert.ok(!Object.keys(team.made).some((k) => k.startsWith('writer-')), 'no Writer for a single document task');
  assert.deepEqual(ans.meta.unverifiedNumbers, []);
});

await t('the legal writer, direct mode: no CEO, the current document goes to the writer; a reply alone keeps the document', async () => {
  const history = [{ question: 'תנסח תגובה', answer: 'הטיוטה מוכנה', role: 'drafter', documentId: 'DOC1' }];
  const direct = { member: 'drafter', documentOf: 5, document: { id: 'DOC1', title: 'תגובה', version: 1, url: 'https://docs.google.com/document/d/DOC1', text: '# תגובה\n\n1. פסקה ראשונה' } };
  // a question about the draft: the writer answers, "document": null → the same document stays, unchanged
  let hub = teamHub({ question: 'למה בחרת בנימוק הראשון?', history, request: { direct } });
  let team = fakeTeam({ ceoText: '{"clarify":"should never be asked","tasks":[]}', planText: '{"calcs":[]}', draftText: '{"title":"תגובה","document":null,"reply":"כי ההחלטה האחרונה קבעה מועד.","missing":[]}' });
  let out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.triage.by, 'direct');
  assert.ok(!team.made.ceo, 'no CEO call in direct mode');
  const prompt = team.made.draft.calls[0];
  assert.ok(prompt.startsWith('Work on the document') && prompt.includes('פסקה ראשונה') && prompt.includes('<history>'));
  assert.ok(team.made.drafter.planner.calls[0].includes('their instruction for the document'));
  assert.ok(!hub.calls.some(([, p]) => p.endsWith('/document')), 'nothing saved');
  let ans = answerPosted(hub);
  assert.equal(ans.answer, 'כי ההחלטה האחרונה קבעה מועד.');
  assert.equal(ans.meta.document.id, 'DOC1');
  assert.equal(ans.meta.document.unchanged, true);
  assert.equal(ans.meta.team.direct, true);
  assert.equal(ans.meta.team.draft.changed, false);
  // a change: the revised document is saved in place
  hub = teamHub({ question: 'קצר את הרקע', history, request: { direct } });
  team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[]}', planText: '{"calcs":[]}', draftText: JSON.stringify({ title: 'תגובה', document: '# תגובה\n\n1. ' + 'רקע קצר. '.repeat(8), reply: 'קיצרתי את הרקע לפסקה אחת.' }) });
  out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(hub.calls.some(([, p]) => p.endsWith('/document')));
  ans = answerPosted(hub);
  assert.equal(ans.meta.team.draft.changed, true);
  assert.equal(ans.answer, 'קיצרתי את הרקע לפסקה אחת.');
});

await t('the legal writer next to the lawyer: the Writer gets the document entry and the answer carries the document', async () => {
  const hub = teamHub({ question: 'תנסח בקשה לעיכוב הליכים בתיק בלודמן, והאם כדאי להגיש אותה?' });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"drafter","task":"תנסח בקשה","mode":"data"},{"id":2,"member":"lawyer","task":"האם כדאי להגיש","mode":"both","depth":"assess","speciality":"business"}],"note":null}', planText: '{"calcs":[]}', writeText: 'הבקשה נוסחה; ההערכה: כדאי.', adviceText: 'כדאי להגיש.', draftText: JSON.stringify({ title: 'בקשה', document: '# בקשה\n\n1. ' + 'נימוק. '.repeat(10), reply: 'הבקשה בנויה משני נימוקים.' }) });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.route.role, 'ceo');
  const w = Object.keys(team.made).find((k) => k.startsWith('writer-'));
  assert.ok(w && team.made[w].calls[0].includes('"document":{"title":"בקשה","made":true,"reply":"הבקשה בנויה משני נימוקים."'));
  const ans = answerPosted(hub);
  assert.equal(ans.meta.document.id, 'DOC1');
  assert.ok(ans.meta.team.members.includes('drafter') && ans.meta.team.members.includes('lawyer'));
});


// ---- the Writer's Excel skill and the chat history (owner 2026-12-26: "the writer should have an extended Excel skill, be exposed to the
// chat history and compose the best, complete answer — partial answers sent the user into an endless loop")
await t('extractFileRequest: the last-line marker is read and removed, with or without its object, a broken object still asks for the file', async () => {
  assert.deepEqual(extractFileRequest('שורה 1\n| א | ב |\n|---|---|\n| 1 | 2 |\n[[file: {"title": "חשבוניות ספקים 2026", "columns": ["date", "amount"]}]]'), { text: 'שורה 1\n| א | ב |\n|---|---|\n| 1 | 2 |', file: { title: 'חשבוניות ספקים 2026', columns: ['date', 'amount'] } });
  assert.deepEqual(extractFileRequest('תשובה\n[[file]]\n'), { text: 'תשובה', file: { title: null, columns: null } });
  assert.deepEqual(extractFileRequest('תשובה\n[[file: {"title": "x", "columns": []}]]'), { text: 'תשובה', file: { title: 'x', columns: null } });
  assert.deepEqual(extractFileRequest('תשובה\n[[file: {broken]]'), { text: 'תשובה', file: { title: null, columns: null } });
  assert.deepEqual(extractFileRequest('תשובה בלי קובץ [[file]] באמצע שורה'), { text: 'תשובה בלי קובץ [[file]] באמצע שורה', file: null });
});

await t('the Writer asks for the complete file: the marker goes to the hub, the answer loses the line, the file is in the result', async () => {
  const hub = teamHub({ question: 'תן לי את כל חשבוניות הספקים של 2026', results: [{ calc: 'pnl', params: {}, result: { rows: [{ a: 1 }] } }] });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"bookkeeper","task":"כל חשבוניות הספקים 2026","mode":"data"}],"note":null}', planText: '{"calcs":[{"calc":"pnl","params":{}}]}', writeText: 'הרשימה המלאה, 312 שורות, בקובץ שמתחת לתשובה.\n| ספק | סכום ₪ |\n|---|---|\n| א | 1 |\n[[file: {"title": "חשבוניות ספקים 2026", "columns": null}]]' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  const f = hub.calls.find(([, p]) => p.endsWith('/file'));
  assert.deepEqual(f[2], { title: 'חשבוניות ספקים 2026', columns: null });
  const a = answerPosted(hub);
  assert.ok(!a.answer.includes('[[file'), 'the marker is not shown');
  assert.ok(a.answer.startsWith('הרשימה המלאה'));
  // the hub keeps meta.file itself (answer() merges it) — the runner does not post the file again
  assert.equal(a.meta.file, undefined);
});

await t('the Writer asks for a file but the hub cannot make it: one line says so, in the user\'s language', async () => {
  const hub = teamHub({ question: 'all supplier invoices of 2026', request: { lang: 'en' }, results: [{ calc: 'pnl', params: {}, result: { rows: [{ a: 1 }] } }], file: { fileError: { code: 'FILE_UNAVAILABLE', message: 'no Drive folder for files is set (JOYA_SHEETS_FOLDER)' } } });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"bookkeeper","task":"all supplier invoices 2026","mode":"data"}],"note":null}', planText: '{"calcs":[{"calc":"pnl","params":{}}]}', writeText: 'The full list is in the file below.\n[[file: {"title": "Supplier invoices 2026"}]]' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const a = answerPosted(hub);
  assert.ok(a.answer.startsWith('The full list is in the file below.'));
  assert.ok(a.answer.endsWith('The complete file could not be made (no Drive folder for files is set (JOYA_SHEETS_FOLDER)); the rows above are what fits here.'));
});

await t('a file the plan already made wins: the Writer\'s marker is dropped and the hub is not asked for another file', async () => {
  const hub = teamHub({ question: 'קובץ של כל החשבוניות', results: [{ calc: 'pnl', params: {}, result: { rows: [{ a: 1 }] } }], planFile: { kind: 'sheet', url: 'u', name: 'planned', rows: 5, tabs: [], show: false } });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"bookkeeper","task":"קובץ החשבוניות","mode":"data"}],"note":null}', planText: '{"calcs":[{"calc":"pnl","params":{}}],"file":{"kind":"sheet","title":"חשבוניות","show":false}}', writeText: 'הקובץ מוכן.\n[[file]]' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(hub.calls.find(([, p]) => p.endsWith('/file')), undefined);
  assert.equal(answerPosted(hub).answer, 'הקובץ מוכן.');
  // the writer's prompt carried the planned file and the results' cut rows are named "in the file"
  const w = Object.values(team.made).find((m) => m.name?.startsWith('writer-'));
  assert.ok(w.calls[0].includes('<file>') && w.calls[0].includes('"name":"planned"'));
});

await t('history: the planners read the last 3 questions, the Writer the whole history with the answers and who answered', async () => {
  const history = Array.from({ length: 6 }, (_, i) => ({ question: `q${i + 1}`, askedAt: `2026-12-26T10:0${i}:00Z`, calcs: [], answer: `a${i + 1}`, role: i % 2 ? 'bookkeeper' : 'analyst' }));
  const ctx = { request: { question: 'q7', lang: 'he', contextKind: 'GENERAL' }, today: '2026-12-26', history, locations: [], roles: [], shifts: [], object: null };
  const plannerBlock = planPrompt(ctx);
  assert.ok(plannerBlock.includes('"q4"') && plannerBlock.includes('"q6"') && !plannerBlock.includes('"q3"'), 'the planner gets the last 3');
  assert.ok(!plannerBlock.includes('"answer"'), 'the planner gets no answers');
  const w = writePrompt(ctx, { results: [] }, { note: null });
  assert.ok(w.includes('"q1"') && w.includes('"q6"'), 'the Writer gets them all');
  assert.ok(w.includes('"answer":"a6"') && w.includes('"answeredBy":"bookkeeper"'), 'with the answers and who answered');
  // without a file the cut rows are named as not shown anywhere; with one as "in the file"
  const big = { results: [{ calc: 'pnl', params: {}, result: { rows: Array.from({ length: 70 }, (_, i) => ({ i, text: 'x'.repeat(1000) })) } }] };
  assert.ok(writePrompt(ctx, big, { note: null }).includes('NOT shown anywhere yet'));
  assert.ok(writePrompt(ctx, { ...big, file: { kind: 'sheet', show: true, rows: 70, tabs: [] } }, { note: null }).includes('all of them are in the file'));
});

// ---- the Writer signs the answer off (owner 2026-12-26: "if the answer is not correct or full it is its duty to tell the CEO for
// completion or look back in the history to compose a full answer")
await t('extractSignoff: the last-line marker is read and removed; a broken object still refuses', async () => {
  assert.deepEqual(extractSignoff('תשובה\n[[incomplete: {"missing": "המכירות של אוקטובר", "need": "sales_summary לאוקטובר 2026, כל הסניפים"}]]'), { text: 'תשובה', incomplete: { missing: 'המכירות של אוקטובר', need: 'sales_summary לאוקטובר 2026, כל הסניפים' } });
  assert.deepEqual(extractSignoff('תשובה\n[[incomplete: {broken]]\n[[file]]'), { text: 'תשובה\n[[file]]', incomplete: { missing: '{broken', need: null } });
  assert.deepEqual(extractSignoff('תשובה שלמה'), { text: 'תשובה שלמה', incomplete: null });
});

await t('sign-off: the Writer finds a part missing → the CEO orders a completing task → it runs → the Writer writes the final answer', async () => {
  const hub = teamHub({ question: 'כמה מכרנו בספטמבר ובאוקטובר?', results: [{ calc: 'employees', params: { month: '2026-09' }, result: { rows: [{ a: 1 }] } }] });
  const ceoText = '{"clarify":null,"tasks":[{"id":1,"member":"analyst","task":"מכירות ספטמבר 2026","mode":"data"}],"note":null}';
  const mergeText = (prompt) => (prompt.includes('refuses to sign the answer off') ? '{"drop":[],"next":[{"member":"analyst","task":"מכירות אוקטובר 2026","mode":"data"}],"note":"אוקטובר נוסף"}' : '{"drop":[],"next":[],"note":null}');
  const writeText = (prompt) => (prompt.includes('<signoff>') ? 'ספטמבר 1 ₪, אוקטובר 1 ₪.' : 'ספטמבר 1 ₪.\n[[incomplete: {"missing": "המכירות של אוקטובר", "need": "מכירות אוקטובר 2026 מהאנליסט"}]]');
  const team = fakeTeam({ ceoText, mergeText, planText: '{"calcs":[{"calc":"employees","params":{"month":"2026-09"}}]}', writeText });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  const steps = stepsOf(hub);
  assert.deepEqual(steps.filter((x) => x === 'write').length, 2, 'the Writer wrote twice');
  assert.ok(steps.includes('completion'), 'the CEO got the completion call');
  assert.equal(steps.filter((x) => x === 'plan').length, 2, 'the completing task was planned');
  const w = team.made['writer-analyst'];
  assert.ok(w.calls[1].includes('<signoff>') && w.calls[1].includes('"missing":"המכירות של אוקטובר"') && w.calls[1].includes('"firstDraft":"ספטמבר 1 ₪."'), 'the second pass carries the sign-off block and the first draft');
  assert.ok(w.calls[1].includes('"task":"מכירות אוקטובר 2026"') && w.calls[1].includes('<tasks>'), 'the second pass lists the added task');
  const ceo = team.made.ceo;
  assert.ok(ceo.calls.some((c) => c.includes('<writer>') && c.includes('"missing":"המכירות של אוקטובר"')), 'the CEO read what the Writer missed');
  const a = answerPosted(hub);
  assert.equal(a.answer, 'ספטמבר 1 ₪, אוקטובר 1 ₪.');
  assert.deepEqual(a.meta.team.signoff, { missing: 'המכירות של אוקטובר', need: 'מכירות אוקטובר 2026 מהאנליסט', completed: true, tasks: 1 });
  assert.equal(a.meta.team.rounds, 2);
});

await t('sign-off: the CEO has no task to add → the Writer\'s first answer stands without the marker, the gap is recorded', async () => {
  const hub = teamHub({ question: 'כמה מכרנו בספטמבר ומה מזג האוויר?', results: [{ calc: 'employees', params: {}, result: { rows: [{ a: 1 }] } }] });
  const ceoText = '{"clarify":null,"tasks":[{"id":1,"member":"analyst","task":"מכירות ספטמבר 2026","mode":"data"}],"note":null}';
  const mergeText = (prompt) => (prompt.includes('refuses to sign the answer off') ? '{"drop":[],"next":[],"note":"אין מקור למזג אוויר"}' : '{"drop":[],"next":[],"note":null}');
  const team = fakeTeam({ ceoText, mergeText, planText: '{"calcs":[{"calc":"employees","params":{}}]}', writeText: 'ספטמבר 1 ₪. למזג האוויר אין נתונים במערכת.\n[[incomplete: {"missing": "מזג האוויר", "need": "מקור חיצוני"}]]' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const steps = stepsOf(hub);
  assert.deepEqual([steps.filter((x) => x === 'write').length, steps.includes('completion')], [1, true]);
  const a = answerPosted(hub);
  assert.equal(a.answer, 'ספטמבר 1 ₪. למזג האוויר אין נתונים במערכת.');
  assert.deepEqual(a.meta.team.signoff, { missing: 'מזג האוויר', need: 'מקור חיצוני', completed: false, tasks: 0 });
});

await t('sign-off without a CEO (the word rules alone): the marker is only removed', async () => {
  const hub = teamHub({ question: 'כמה עובדים יש?', results: [{ calc: 'employees', params: {}, result: { rows: [{ a: 1 }] } }] });
  const team = fakeTeam({ planText: '{"calcs":[{"calc":"employees","params":{}}]}', writeText: '12 עובדים.\n[[incomplete: {"missing": "x", "need": "y"}]]' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const a = answerPosted(hub);
  assert.equal(a.answer, '12 עובדים.');
  assert.equal(a.meta.team.signoff, undefined);
});

// ---- progress and the stop button (owner 2026-12-26)
await t('progress: every stage reports to the hub — what was done, what is left — and the answer is posted as before', async () => {
  const hub = teamHub({ question: 'כמה עובדים ומה המכירות', results: [{ calc: 'employees', params: {}, result: { count: 12 } }] });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"payroll","task":"עובדים"},{"id":2,"member":"analyst","task":"מכירות"}]}', planText: '{"calcs":[{"calc":"employees","params":{}}]}', writeText: '12 עובדים.' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  const prog = hub.calls.filter((c) => c[1].endsWith('/progress')).map((c) => c[2]);
  assert.deepEqual(prog.map((p) => p.stage), ['ceo', 'tasks', 'merge', 'write']);
  assert.deepEqual(prog[0].left, ['המנכ"ל קורא את הבקשה', 'המשימות של חברי הצוות', 'כתיבת התשובה']);
  assert.deepEqual(prog[1].done, ['המנכ"ל חילק 2 משימות']);
  assert.match(prog[1].left[0], /חשב\/ת שכר, אנליסט\/ית עובד\/ים/);
  assert.deepEqual(prog[3].done, ['המנכ"ל חילק 2 משימות', 'חשב/ת שכר: חישוב אחד בוצע', 'אנליסט/ית: חישוב אחד בוצע']);
  assert.deepEqual(prog[3].left, ['כתיבת התשובה']);
  assert.ok(prog.every((p) => typeof p.elapsedMs === 'number'));
  assert.equal(answerPosted(hub).answer, '12 עובדים.');
});
await t('stop: the hub says halt on a progress report — the run stops at the next stage and a short answer says what was done and what was not (not a failure)', async () => {
  const hub = teamHub({ question: 'כמה עובדים', results: [{ calc: 'employees', params: {}, result: { count: 12 } }], haltAt: 'tasks' });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"payroll","task":"עובדים"}]}', planText: '{"calcs":[{"calc":"employees","params":{}}]}', writeText: 'לא אמור להיכתב' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.stopped, 'HALTED');
  const a = answerPosted(hub);
  assert.equal(a.failed, undefined);
  assert.match(a.answer, /^הופסק לבקשתך אחרי \d+ שניות\.\nבוצע: המנכ"ל חילק משימה אחת\nלא בוצע: חשב\/ת שכר עובד\/ים · /); // stopped during the task: its computation never ran
  assert.ok(!hub.calls.some((c) => c[1].endsWith('/compute')), 'no computation after the stop');
  assert.equal(a.meta.halted, true);
  assert.equal(a.meta.progress.stage, 'tasks');
  assert.ok(!Object.values(team.made).some((m) => m.name?.startsWith('writer-') && m.calls.length), 'the Writer was not called');
});
await t('model: the soft limit tells onSlow and the call goes on; the hard limit fails with TIMEOUT; the stop signal fails with HALTED', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'joya-model-'));
  // node plays the CLI: the prompt is a script that prints the JSON result at once and exits after 800 ms
  const script = (ms) => `setTimeout(() => {}, ${ms}); JSON.stringify({ result: 'ok', is_error: false, total_cost_usd: 0 })`;
  const slow = [];
  const m1 = new TriageModel({ cli: 'node', model: 'x', workDir, systemPrompt: 'x', timeoutMs: 300, hardTimeoutMs: 3000 });
  const r1 = await m1.call(script(800), { onSlow: (ms) => slow.push(ms) });
  assert.equal(r1.text, 'ok');
  assert.equal(slow.length, 1);
  assert.ok(slow[0] >= 250 && slow[0] < 800, String(slow[0]));
  const m2 = new TriageModel({ cli: 'node', model: 'x', workDir, systemPrompt: 'x', timeoutMs: 200, hardTimeoutMs: 450 });
  await assert.rejects(m2.call(script(3000), { onSlow: () => {} }), (e) => e.code === 'TIMEOUT' && /450 ms/.test(e.message));
  const m3 = new TriageModel({ cli: 'node', model: 'x', workDir, systemPrompt: 'x', timeoutMs: 200 }); // no hard limit: fails at the soft one, as before
  await assert.rejects(m3.call(script(3000)), (e) => e.code === 'TIMEOUT' && /200 ms/.test(e.message));
  const ac = new AbortController();
  const m4 = new TriageModel({ cli: 'node', model: 'x', workDir, systemPrompt: 'x', timeoutMs: 5000 });
  setTimeout(() => ac.abort(), 100);
  await assert.rejects(m4.call(script(3000), { signal: ac.signal }), (e) => e.code === 'HALTED');
  await assert.rejects(m4.call(script(10), { signal: ac.signal }), (e) => e.code === 'HALTED'); // already stopped: no process is started
});


// ---- the chat-experience review of 2026-12-31 (owner: memory across turns, ask instead of assume, never a cut list)
const MEMORY = [
  { question: 'תשלומי ביקום לפי חודש ינואר–ספטמבר', calcs: [{ calc: 'payments_summary', params: { group: 'month' } }], role: 'analyst', answer: 'טבלה…', assumed: [{ what: 'period', value: 'ינואר–ספטמבר 2026', alternatives: ['ינואר–אוקטובר 2026'] }], feedback: { vote: 'down', reason: 'חסרים חודשים' }, results: [{ calc: 'payments_summary', params: { group: 'month' }, result: { byPeriod: [{ period: '2026-01', total: 111000 }, { period: '2026-09', total: 99000 }] } }] },
];
await t('memory: the Writer gets <history_results> with the stored results, the assumptions and the 👎; the planner does not', async () => {
  const hub = teamHub({ question: 'תוסיף את אוקטובר לטבלה', history: MEMORY });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[{"id":1,"member":"analyst","task":"תשלומי ביקום אוקטובר 2026 לפי חודש","mode":"data"}],"reuse":true,"assumed":[{"what":"period","value":"אוקטובר 2026","alternatives":["ספטמבר–אוקטובר"]}],"note":"ינואר–ספטמבר מהזיכרון"}', planText: '{"calcs":[{"calc":"payments_summary","params":{"group":"month","from":"2026-10-01","to":"2026-10-31"}}]}', writeText: 'ינואר 111,000 · ספטמבר 99,000 · אוקטובר 88,000' });
  const hub2 = teamHub({ question: 'תוסיף את אוקטובר לטבלה', history: MEMORY, results: [{ calc: 'payments_summary', params: { group: 'month' }, result: { byPeriod: [{ period: '2026-10', total: 88000 }] } }] });
  await handle({ id: 7, hub: hub2, planner: model('x'), writer: model('x'), log: {}, team });
  const w = team.made['writer-analyst'].calls[0];
  assert.ok(w.includes('<history_results>') && w.includes('111000') && w.includes('"userFeedback":{"vote":"down"') && w.includes('"assumed":[{"what":"period"'));
  assert.ok(w.includes('REUSE: the earlier results'));
  assert.ok(!team.made.analyst.planner.calls[0].includes('<history_results>'));
  const ceo = team.made.ceo.calls[0];
  assert.ok(ceo.includes('"results":[{"calc":"payments_summary"') && !ceo.includes('111000'), 'the CEO sees which results the memory has, not the data');
  const a = answerPosted(hub2);
  assert.deepEqual(a.meta.unverifiedNumbers, [], 'the numbers reused from the memory are known numbers');
  assert.deepEqual(a.meta.team.assumed, [{ what: 'period', value: 'אוקטובר 2026', alternatives: ['ספטמבר–אוקטובר'] }]);
  assert.deepEqual(a.meta.team.reuse, [1]);
  void hub;
});
await t('memory: reuse with no task at all — no compute, the Writer answers from the memory, the badge says so', async () => {
  const hub = teamHub({ question: 'אותה טבלה בלי ספטמבר', history: MEMORY });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[],"reuse":true,"note":"רק ינואר"}', writeText: 'ינואר 111,000' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  assert.ok(!hub.calls.some(([, p]) => p.endsWith('/compute')));
  const a = answerPosted(hub);
  assert.equal(a.meta.team.badge, 'מנכ"ל (מזיכרון הצ׳אט)');
  assert.deepEqual(a.meta.unverifiedNumbers, []);
  assert.deepEqual(stepsOf(hub), ['ceo', 'write']);
});
await t('memory: reuse asked but the memory is empty → the word rules\' task runs as before', async () => {
  const hub = teamHub({ question: 'כמה עובדים פעילים', history: [] });
  const team = fakeTeam({ ceoText: '{"clarify":null,"tasks":[],"reuse":true}', planText: '{"calcs":[{"calc":"employees","params":{}}]}' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  assert.ok(hub.calls.some(([, p]) => p.endsWith('/compute')));
});
await t('clarify with options: the chips reach the chat in meta.team.options (distinct, at most 5)', async () => {
  const hub = teamHub({ question: 'דוח מע"מ' });
  const team = fakeTeam({ ceoText: '{"clarify":"לאיזה חודש ואיזה דוח?","options":["נובמבר 2026 – דוח מלא","נובמבר 2026 – הכנסות בלבד","נובמבר 2026 – הכנסות בלבד","אוקטובר 2026 – דוח מלא","א","ב","ג"],"tasks":[]}' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  const a = answerPosted(hub);
  assert.equal(a.meta.team.mode, 'clarify');
  assert.deepEqual(a.meta.team.options, ['נובמבר 2026 – דוח מלא', 'נובמבר 2026 – הכנסות בלבד', 'אוקטובר 2026 – דוח מלא', 'א', 'ב']);
});
await t('normalizeTriage: assumed is cleaned (unknown what → other, 5 at most, 4 alternatives), reuse only when true', () => {
  const x = normalizeTriage({ tasks: [{ member: 'analyst', task: 't' }], reuse: 'yes', assumed: [{ what: 'weird', value: ' v ', alternatives: ['a', 'a', 'b', 'c', 'd', 'e'] }, { what: 'period' }, null] }, { role: 'CHAIN_ADMIN', isAdmin: true, payroll: true });
  assert.equal(x.reuse, false);
  assert.deepEqual(x.assumed, [{ what: 'other', value: 'v', alternatives: ['a', 'b', 'c', 'd'] }]);
  assert.equal(normalizeTriage({ tasks: [] }, {}, { fallback: { id: 1, member: 'gm', task: 'q' } }).tasks.length, 1);
  assert.equal(normalizeTriage({ tasks: [], reuse: true }, {}, { fallback: { id: 1, member: 'gm', task: 'q' } }).tasks.length, 0);
});
await t('never a cut list: a result list over 60 rows, no file, list words in the question → the system asks the hub for the file and says so', async () => {
  const rows = Array.from({ length: 217 }, (_, i) => ({ n: i + 1 }));
  const hub = teamHub({ question: 'כל התנועות של אוקטובר', results: [{ calc: 'bank_transactions', params: {}, result: { rows } }], file: { file: { kind: 'sheet', url: 'u', name: 'n', rows: 217, tabs: [] } } });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"bookkeeper","task":"t","mode":"data"}]}', planText: '{"calcs":[{"calc":"bank_transactions","params":{}}]}', writeText: 'הנה 60 התנועות הראשונות.' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(hub.calls.some(([, p, b]) => p.endsWith('/file') && b.auto === true));
  const a = answerPosted(hub);
  assert.ok(a.answer.endsWith('הרשימה המלאה (217 שורות) בקובץ שמתחת לתשובה.'), a.answer);
  assert.equal(a.meta.team.autoFile, true);
  assert.deepEqual(cutLists([{ calc: 'x', result: { rows } }, { calc: 'y', result: { rows: [1, 2] } }, { calc: 'z', error: 'e' }]), [{ calc: 'x', rows: 217 }]);
  assert.ok(wantsRows('כל התנועות', '') && wantsRows('x', '| a | b |\n|---|---|\n| 1 | 2 |') && !wantsRows('מה היתרה', 'היתרה 5'));
});
await t('never a cut list: a status question with a big by-product list makes no file', async () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({ n: i }));
  const hub = teamHub({ question: 'מה היתרה בבנק', results: [{ calc: 'bank_summary', params: {}, result: { balance: 5, rows } }] });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"bookkeeper","task":"t","mode":"data"}]}', planText: '{"calcs":[{"calc":"bank_summary","params":{}}]}', writeText: 'היתרה 5 ₪.' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(!hub.calls.some(([, p]) => p.endsWith('/file')));
});
await t('historyResultsBlock: only the items with stored results, tagged by their place in the history', () => {
  const b = historyResultsBlock({ history: [{ question: 'a' }, { question: 'b', results: [{ calc: 'c', params: {}, result: { x: 1 } }] }] });
  assert.equal(b[0], '<history_results>');
  assert.deepEqual(JSON.parse(b[1]), [{ item: 2, question: 'b', results: [{ calc: 'c', params: {}, result: { x: 1 } }] }]);
  assert.deepEqual(historyResultsBlock({ history: [{ question: 'a' }] }), []);
});

await t('fast path: a known report with its period skips the CEO — the member\'s task at once, the fast Writer, meta.team.by fast, the tool link', async () => {
  const hub = teamHub({ question: 'דוח התאמת בנק מפורט לחודש נובמבר 2026' });
  const team = fakeTeam({ ceoText: '{"clarify":"should not be asked","tasks":[]}', planText: '{"calcs":[{"calc":"pnl","params":{}}]}', writeText: 'הדוח מוכן.' });
  const out = await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.equal(out.answered, true);
  assert.ok(!team.made.ceo, 'the CEO was not called');
  assert.ok(team.made['fast-writer-bookkeeper'] && !team.made['writer-bookkeeper'], 'the fast Writer wrote');
  assert.ok(team.made.bookkeeper.planner.calls[0].includes('The CEO matched it to the request type "דוח התאמת בנק מפורט"'));
  const a = answerPosted(hub);
  assert.deepEqual([a.meta.team.by, a.meta.team.fast, a.meta.team.tool?.path, a.meta.team.types], ['fast', true, '/accounting/bank-recon', ['bank-recon']]);
  assert.deepEqual(stepsOf(hub), ['plan', 'write']);
  assert.ok(hub.calls.some(([, p, b]) => p.endsWith('/progress') && b.done.includes('דוח מוכר: ישר לחבר הצוות')));
});
await t('fast path: a reply to a CEO clarification with no period of its own, or JOYA_FAST_PATH off, goes through the CEO', async () => {
  const hub = teamHub({ question: 'דשבורד יומי', history: [{ question: 'דוח התאמת בנק', role: 'ceo', answer: 'לאיזה חודש?' }] });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"bookkeeper","task":"t","mode":"data"}]}', planText: '{"calcs":[]}' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(team.made.ceo, 'the CEO read the reply');
  const hub2 = teamHub({ question: 'דוח התאמת בנק מפורט לחודש נובמבר 2026' });
  const team2 = { ...fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"bookkeeper","task":"t","mode":"data"}]}', planText: '{"calcs":[]}' }), fastPath: false };
  await handle({ id: 7, hub: hub2, planner: model('x'), writer: model('x'), log: {}, team: team2 });
  assert.ok(team2.made.ceo, 'the switch turns the fast path off');
});

await t('a reply to an earlier answer: the replied-to item stays in the planner\'s history, the CEO and the Writer see request.replyTo, no fast path', async () => {
  const history = [
    { question: 'דשבורד יומי', role: 'analyst', answer: 'נתניה 56,880', repliedTo: true, results: [{ calc: 'daily_dashboard', params: {}, result: { rows: [{ r: 'נתניה', revenue: 56880 }] } }] },
    { question: 'q2', role: 'gm', answer: 'a2' },
    { question: 'q3', role: 'gm', answer: 'a3' },
    { question: 'q4', role: 'gm', answer: 'a4' },
  ];
  const hub = teamHub({ question: 'דוח התאמת בנק מפורט לחודש נובמבר 2026', history, request: { replyTo: { id: 616, question: 'דשבורד יומי' } } });
  const team = fakeTeam({ ceoText: '{"tasks":[{"id":1,"member":"analyst","task":"t","mode":"data"}],"reuse":true}', planText: '{"calcs":[]}', writeText: 'נתניה 56,880' });
  await handle({ id: 7, hub, planner: model('x'), writer: model('x'), log: {}, team });
  assert.ok(team.made.ceo, 'a reply never takes the fast path');
  assert.ok(team.made.ceo.calls[0].includes('"replyTo":{"id":616') && team.made.ceo.calls[0].includes('"repliedTo":true'));
  const plan = team.made.analyst.planner.calls[0];
  const hist = JSON.parse(plan.split('<history>\n')[1].split('\n</history>')[0]);
  assert.deepEqual(hist.map((h) => h.question), ['דשבורד יומי', 'q2', 'q3', 'q4'], 'the last 3 plus the replied-to answer');
  const w = team.made['writer-analyst'].calls[0];
  assert.ok(w.includes('"replyTo":{"id":616') && w.includes('<history_results>'));
  assert.deepEqual(answerPosted(hub).meta.unverifiedNumbers, []);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
