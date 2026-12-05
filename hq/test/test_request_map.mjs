// The request map (lib/requestMap.js): the detector, the answer's shape, every type's member is a known one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REQUEST_TYPES, GROUPS, TOOLS, isRequestMapQuestion, requestMapAnswer, ceoMapLines, toolLabel } from '../lib/requestMap.js';
import { MEMBER_IDS } from '../lib/teamMap.js';

test('the request-map question', () => {
  for (const s of ['מפת הבקשות', 'תראה לי את רשימת הבקשות', 'מה אתה יודע לעשות?', 'אילו בקשות אפשר לבקש', 'request map', 'what can you do']) assert.equal(isRequestMapQuestion(s), true, s);
  for (const s of ['כמה מכרנו אתמול', 'מי בצוות ה-AI', 'בקשה להעברה בנקאית', '']) assert.equal(isRequestMapQuestion(s), false, s);
});

test('every type is complete and belongs to a group and a member', () => {
  const ids = new Set();
  for (const t of REQUEST_TYPES) {
    assert.ok(!ids.has(t.id), 'unique id ' + t.id);
    ids.add(t.id);
    assert.ok(GROUPS.he[t.group], t.id + ' group');
    assert.ok([...MEMBER_IDS, 'ceo', 'system'].includes(t.member), t.id + ' member ' + t.member);
    for (const k of ['he', 'ex', 'how', 'out']) assert.ok(typeof t[k] === 'string' && t[k].length > 3, t.id + ' ' + k);
    assert.ok(Number.isInteger(t.count) && t.count >= 0, t.id + ' count');
  }
  assert.ok(REQUEST_TYPES.length >= 40);
  for (const t of REQUEST_TYPES) if (t.tool) assert.ok(TOOLS[t.tool], t.id + ' tool ' + t.tool);
});

test('the CEO\'s lines: only the members the user may ask, the tool named, the system group left out', () => {
  const all = ceoMapLines(['analyst', 'bookkeeper', 'cpa', 'payroll', 'lawyer']);
  assert.ok(all.includes('- bank-recon (bookkeeper):') && all.includes('tool /accounting/bank-recon'));
  assert.ok(!all.includes('request-map') && !all.includes('team-map'));
  const manager = ceoMapLines(['analyst', 'payroll']);
  assert.ok(manager.includes('- employees (payroll)') && !manager.includes('(bookkeeper)') && !manager.includes('(lawyer)'));
  assert.equal(toolLabel('/cheques'), 'שיקים לפרעון');
  assert.equal(toolLabel('/nowhere'), null);
});

test('the answer: an intro, one table per group, every type once, both languages', () => {
  for (const lang of ['he', 'en']) {
    const text = requestMapAnswer(lang);
    for (const g of Object.keys(GROUPS.he)) assert.ok(text.includes(GROUPS[lang][g] + ':'), lang + ' ' + g);
    for (const t of REQUEST_TYPES) assert.equal(text.split('| ' + t.he + ' |').length - 1, 1, lang + ' ' + t.id);
    assert.ok(/\| --- \|/.test(text));
  }
});
