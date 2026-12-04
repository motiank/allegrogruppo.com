// The team's answer about itself (lib/teamMap.js): which questions are about the AI team (not the restaurant's staff), and that the
// answer names every member in both languages, with the asking user's own members.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTeamQuestion, teamMapAnswer, MEMBERS, MEMBER_IDS, memberAllowed } from '../lib/teamMap.js';

test('questions about the AI team', () => {
  for (const s of ['מי בצוות ה-AI ואיך הוא עובד?', 'תמפה את הצוות', 'מפת הצוות', 'מבנה הצוות שלך', 'מי אתה?', 'מי אתם', 'מי עונה לי על השאלות?', 'איך הצוות שלך בנוי', 'איזה מודל אתה', 'איזה סוכנים יש במערכת', 'מה אתה יודע לעשות', 'map the team', 'who are you', 'which agents do you have', 'how does the team work', 'team structure', 'what can you do'])
    assert.equal(isTeamQuestion(s), true, s);
});

test("the restaurant's own team is not the AI team", () => {
  for (const s of ['כמה אנשי צוות עבדו אתמול?', 'מי בצוות המטבח היום', 'צוות המשמרת של הערב', 'איך הצוות עובד במשמרת הבוקר', 'how many hours did the team work yesterday', 'who is on the team this shift', 'מי עזב ומי חדש בחודש שעבר', 'תזרים מזומנים לשלושה חודשים', 'כמה מכרנו אתמול', ''])
    assert.equal(isTeamQuestion(s), false, s);
});

test('the answer names every member, in both languages, and the members of the asking user', () => {
  for (const lang of ['he', 'en']) {
    const text = teamMapAnswer(lang, { isAdmin: true });
    for (const id of MEMBER_IDS) assert.ok(text.includes(MEMBERS[id].badge[lang]), `${lang}: ${id}`);
    assert.ok(/\| --- \|/.test(text), 'one Markdown table');
    assert.ok(text.includes('Opus') && text.includes('Sonnet') && text.includes('Haiku'), 'the models are named');
  }
  const manager = teamMapAnswer('he', { isAdmin: false, payroll: true });
  const mine = manager.split('\n').find((l) => l.startsWith('לפי ההרשאות שלך'));
  assert.ok(mine.includes('מנכ"ל') && mine.includes('אנליסט/ית') && mine.includes('חשב/ת שכר') && !mine.includes('רו"ח'), mine);
});

test('who may ask whom', () => {
  assert.deepEqual(MEMBER_IDS.filter((id) => memberAllowed(id, { role: 'ACCOUNTANT' })), ['gm', 'analyst', 'bookkeeper']);
  assert.deepEqual(MEMBER_IDS.filter((id) => memberAllowed(id, { isAdmin: true })), MEMBER_IDS);
  assert.deepEqual(MEMBER_IDS.filter((id) => memberAllowed(id, {})), ['gm', 'analyst']);
});
