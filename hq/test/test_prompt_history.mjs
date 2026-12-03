// The chat field's history and grey completion (lib/promptHistory.js, owner 2026-12-03).
//   node --test hq/test/test_prompt_history.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeHistory, completionOf, stepHistory, caretOnFirstLine, caretOnLastLine } from '../lib/promptHistory.js';

const H = ['מי עזב ומי חדש ברעננה בנובמבר 2026?', 'כמה מכרנו בשבוע שעבר?', 'מי עזב ומי חדש ברמת החייל?', 'What were the sales in Tel Aviv last month?'];

test('mergeHistory: the live chat first, then the server, no repeats, trimmed', () => {
  assert.deepEqual(mergeHistory(['  שאלה חדשה ', 'כמה מכרנו בשבוע שעבר?'], H), ['שאלה חדשה', 'כמה מכרנו בשבוע שעבר?', H[0], H[2], H[3]]);
  assert.deepEqual(mergeHistory(null, ['a', 'A', '', ' a ']), ['a']);
});

test('completionOf: a prefix match is shown in place (newest first), a word match as a hint, nothing for an empty field', () => {
  assert.deepEqual(completionOf('מי עזב', H), { kind: 'prefix', full: H[0], rest: ' ומי חדש ברעננה בנובמבר 2026?' });
  assert.deepEqual(completionOf('  מי עזב', H), { kind: 'prefix', full: '  ' + H[0], rest: ' ומי חדש ברעננה בנובמבר 2026?' });
  assert.deepEqual(completionOf('what were', H), { kind: 'prefix', full: H[3], rest: ' the sales in Tel Aviv last month?' });
  assert.deepEqual(completionOf('רמת החייל', H), { kind: 'match', full: H[2] });
  assert.deepEqual(completionOf('מכרנו שבוע', H), { kind: 'match', full: H[1] });
  assert.equal(completionOf('', H), null);
  assert.equal(completionOf('   ', H), null);
  assert.equal(completionOf(H[1], H), null); // already typed in full
  assert.equal(completionOf('xyz', H), null);
  // the section's fixed questions come after the history
  assert.deepEqual(completionOf('דוח', [], ['דוח מע"מ לחודש שעבר']), { kind: 'prefix', full: 'דוח מע"מ לחודש שעבר', rest: ' מע"מ לחודש שעבר' });
  assert.deepEqual(completionOf('דוח', ['דוח בנק'], ['דוח מע"מ']), { kind: 'prefix', full: 'דוח בנק', rest: ' בנק' });
});

test('stepHistory: up = older, down = newer, -1 = the draft, the ends stop', () => {
  assert.equal(stepHistory(H, -1, 1), 0);
  assert.equal(stepHistory(H, 0, 1), 1);
  assert.equal(stepHistory(H, 3, 1), 3);
  assert.equal(stepHistory(H, 1, -1), 0);
  assert.equal(stepHistory(H, 0, -1), -1);
  assert.equal(stepHistory(H, -1, -1), -1);
  assert.equal(stepHistory([], -1, 1), -1);
});

test('caret lines: ↑ only on the first line, ↓ only on the last', () => {
  assert.equal(caretOnFirstLine('a\nb', 1), true);
  assert.equal(caretOnFirstLine('a\nb', 2), false);
  assert.equal(caretOnLastLine('a\nb', 2), true);
  assert.equal(caretOnLastLine('a\nb', 0), false);
  assert.equal(caretOnFirstLine('abc', 3) && caretOnLastLine('abc', 0), true);
});
