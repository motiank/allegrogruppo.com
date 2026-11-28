// The two-links answer (lib/pageChoice.js): which questions get the שקלפ page or the bank lines page, and with what.
//   node --test hq/test/test_page_choice.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageChoice, monthOf } from '../lib/pageChoice.js';

const today = '2026-11-28';

test('שקלפ questions go to the cheques page', () => {
  for (const s of ['שקלפ', 'תראה לי את השקל"פ', 'שיקים לפרעון של פסטה לינה', "צ'קים לפירעון בדצמבר", 'מה השיקים העתידיים', 'show me the future cheques', 'cheques due next month', 'upcoming checks']) {
    assert.equal(pageChoice(s, { today })?.kind, 'cheques', s);
  }
  assert.equal(pageChoice('שקלפ', { companyKey: 'pastalina', today }).path, '/cheques?company=pastalina');
  assert.equal(pageChoice("צ'קים לפירעון בדצמבר", { companyKey: 'pastalina', today }).path, '/cheques?company=pastalina&month=2026-12');
  assert.equal(pageChoice('cheques due next month', { today }).path, '/cheques?month=2026-12');
});

test('bank move questions go to the bank lines page', () => {
  for (const s of ['תנועות בנק', 'תראה לי את תנועות הבנק של נובמבר', 'תנועות בחשבון', 'דף הבנק', 'bank transactions', 'the bank moves of last month', 'bank statement']) {
    assert.equal(pageChoice(s, { today })?.kind, 'bankLines', s);
  }
  assert.equal(pageChoice('תנועות בנק', { companyKey: 'allegro', today }).path, '/bank/lines?company=allegro');
  assert.equal(pageChoice('the bank moves of last month', { today }).path, '/bank/lines?from=2026-10-01&to=2026-10-31');
  assert.equal(pageChoice('תנועות הבנק של נובמבר', { today }).path, '/bank/lines?from=2026-11-01&to=2026-11-30');
});

test('other questions, "here" and reconciliation get no choice', () => {
  for (const s of ['', 'כמה מכרנו אתמול', 'שיק 12345 של מי', 'דוח התאמת בנק', 'bank reconciliation for 2026', 'תנועות בנק כאן בצ\'אט', 'show the future cheques here', 'תנועות מלאי']) {
    assert.equal(pageChoice(s, { today }), null, s);
  }
});

test('monthOf', () => {
  assert.equal(monthOf('שקלפ דצמבר', today), '2026-12');
  assert.equal(monthOf('שקלפ ינואר', today), '2027-01'); // more than 6 months behind → next year
  assert.equal(monthOf('תנועות בנק של ספטמבר', today), '2026-09');
  assert.equal(monthOf('תנועות בנק מרץ 2025', today), '2025-03');
  assert.equal(monthOf('החודש', today), '2026-11');
  assert.equal(monthOf('שקלפ', today), null);
  assert.equal(monthOf('שקלפ', null), null);
});
