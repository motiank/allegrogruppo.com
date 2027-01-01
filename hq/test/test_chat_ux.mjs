// The chat-experience helpers of 2026-12-31 (pure): the error kinds, the memory window, the sources footer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { errorKind, retryable } from '../lib/chatErrors.js';
import { memoryStartId, groupThreads } from '../lib/chatMemory.js';
import { sourcesOf, sourcesLine, periodText } from '../lib/answerSources.js';
import { fastPath, FAST_TYPES } from '../lib/fastPath.js';
import { REQUEST_TYPES } from '../lib/requestMap.js';

test('errorKind: the raw server errors map to one kind each', () => {
  assert.equal(errorKind('claude error: Failed to authenticate: OAuth session expired'), 'login');
  assert.equal(errorKind('no answer from the AI runner in time'), 'runner');
  assert.equal(errorKind('model call timed out after 150000 ms'), 'timeout');
  assert.equal(errorKind("bookkeeper's planner did not answer within 60 s"), 'timeout');
  assert.equal(errorKind('Unexpected token u in JSON at position 0'), 'model');
  assert.equal(errorKind('the model gave no JSON object'), 'model');
  assert.equal(errorKind('the books (finance data) are for the chain admin only'), 'access');
  assert.equal(errorKind(''), 'other');
  assert.equal(errorKind('something else'), 'other');
  assert.ok(retryable('timeout') && retryable('login') && !retryable('access'));
});

test('memoryStartId: the oldest of the last 8 answered questions of the last 12 hours; choice / map answers do not count', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const at = (h) => new Date(now - h * 3600_000).toISOString();
  const items = [
    { id: 1, status: 'ANSWERED', createdAt: at(20) }, // too old
    { id: 2, status: 'ANSWERED', createdAt: at(5) },
    { id: 3, status: 'ANSWERED', createdAt: at(4), meta: { choice: { kind: 'cheques' } } }, // not remembered
    { id: 4, status: 'FAILED', createdAt: at(3) },
    { id: 5, status: 'ANSWERED', createdAt: at(2) },
    { id: 6, status: 'THINKING', createdAt: at(0) },
  ];
  assert.equal(memoryStartId(items, { max: 8, hours: 12, now }), 2);
  assert.equal(memoryStartId(items, { max: 1, hours: 12, now }), 5);
  assert.equal(memoryStartId(items, { max: 8, hours: 1, now }), null);
  assert.equal(memoryStartId([], { now }), null);
});

test('sourcesOf: one entry per source with the periods, special calcs named apart', () => {
  const calcs = [
    { calc: 'sales_summary', params: { from: '2026-11-01', to: '2026-11-30' }, result: { period: { from: '2026-11-01', to: '2026-11-30' } } },
    { calc: 'payments_summary', params: { from: '2026-11-01', to: '2026-11-30' }, result: {} },
    { calc: 'pnl', params: { from: '2026-11-01', to: '2026-11-30' }, result: {} },
    { calc: 'vat_statement', params: { month: '2026-11' }, result: { period: { month: '2026-11' } } },
    { calc: 'bank_summary', params: {}, error: 'boom' },
  ];
  assert.deepEqual(sourcesOf(calcs), [
    { name: 'Beecomm (קופה)', periods: ['1.11.2026–30.11.2026'] },
    { name: 'Beecomm (תשלומים)', periods: ['1.11.2026–30.11.2026'] },
    { name: 'חשבשבת (הספרים)', periods: ['1.11.2026–30.11.2026'] },
    { name: 'Beecomm + ארכיון החשבוניות + חשבשבת', periods: ['11/2026'] },
  ]);
  assert.equal(sourcesLine([calcs[0]]), 'Beecomm (קופה) · 1.11.2026–30.11.2026');
  assert.equal(sourcesLine([calcs[0]], 'en'), 'Beecomm (register) · 1.11.2026–30.11.2026');
  assert.equal(periodText({ params: { asOf: '2026-12-27' } }), '27.12.2026');
  assert.equal(periodText({ params: {} }), null);
  assert.deepEqual(sourcesOf([]), []);
});

test('fastPath: a recurring report with its period → the type and its member, no CEO', () => {
  const ids = new Set(REQUEST_TYPES.map((t) => t.id));
  for (const f of FAST_TYPES) assert.ok(ids.has(f.id), `${f.id} is in the request map`);
  assert.deepEqual(fastPath('דוח התאמת בנק מפורט לחודש נובמבר 2026'), { type: 'bank-recon', member: 'bookkeeper', task: 'דוח התאמת בנק מפורט לחודש נובמבר 2026', typeHint: { he: 'דוח התאמת בנק מפורט', how: REQUEST_TYPES.find((t) => t.id === 'bank-recon').how }, tool: '/accounting/bank-recon', assumed: null });
  assert.equal(fastPath('דוח מע"מ לחודש נובמבר').type, 'vat-statement');
  assert.equal(fastPath('הכנסות למע"מ נובמבר 2026').type, 'vat-report');
  assert.equal(fastPath('מע"מ תשומות לחודש אוקטובר').type, 'vat-input');
  assert.equal(fastPath('bank reconciliation for 11/2026').type, 'bank-recon');
  assert.equal(fastPath('מה המחזורים של כל מסעדה באוקטובר').type, 'sales-period');
});
test('fastPath: a fixed-default type needs no period and shows the default as an assumption', () => {
  const f = fastPath('גיליון התלושים של רעננה');
  assert.equal(f.type, 'payslips');
  assert.deepEqual(f.assumed, [{ what: 'period', value: 'החודש שעבר (חודש השכר האחרון)', alternatives: [] }]);
  assert.equal(fastPath('גיליון התלושים של רעננה לנובמבר').assumed, null);
  assert.equal(fastPath('who left and who is new', { lang: 'en' }).assumed[0].value, 'the last full month');
  assert.equal(fastPath('דשבורד יומי').type, 'daily-dashboard');
});
test('fastPath: not taken — no period for a said-period type, a follow-up, a complaint, a clarification reply, a file, a forbidden member', () => {
  assert.equal(fastPath('דוח מע"מ'), null);
  assert.equal(fastPath('דוח התאמת בנק'), null);
  assert.equal(fastPath('דוח מע"מ לחודש נובמבר שוב'), null);
  assert.equal(fastPath('תוסיף לדוח התאמת בנק של נובמבר את סעיף 3'), null);
  assert.equal(fastPath('ובאוקטובר דוח מע"מ'), null);
  assert.equal(fastPath('לא ענית — דוח מע"מ נובמבר חסר'), null);
  assert.equal(fastPath('דשבורד יומי', { history: [{ role: 'ceo' }] }), null, 'no period of its own after a clarification: the CEO reads it');
  assert.equal(fastPath('נובמבר', { history: [{ role: 'ceo' }] }), null);
  assert.equal(fastPath('מי עזב ומי חדש ברעננה בנובמבר 2026', { history: [{ role: 'ceo' }] })?.type, 'staff-changes', 'a complete question with its period is fast even after a clarification');
  assert.equal(fastPath('דוח מע"מ נובמבר', { attachment: true }), null);
  assert.equal(fastPath('דוח מע"מ נובמבר', { allowed: () => false }), null);
  assert.equal(fastPath('כמה עובדים יש לנו'), null);
  assert.equal(fastPath(''), null);
});

test('groupThreads: replies join the box of their root, rounds ascending, the thread just replied to comes last', () => {
  const items = [
    { id: 5, meta: { threadRoot: 1, replyTo: { id: 1 } } },
    { id: 4 },
    { id: 3, meta: { threadRoot: 2, replyTo: { id: 2 } } },
    { id: 2 },
    { id: 1 },
    { id: 9, meta: { threadRoot: 7 } }, // its root was deleted: its own box, still under its root id
  ];
  assert.deepEqual(groupThreads(items).map((g) => g.map((r) => r.id)), [[2, 3], [4], [1, 5], [9]]);
  assert.deepEqual(groupThreads([]), []);
});
