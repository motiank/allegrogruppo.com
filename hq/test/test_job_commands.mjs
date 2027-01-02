// The update jobs from the chat (owner 2027-01-02: "אנא עדכן טבלת עובדים מהשיפט"): the command words (shared/jobCommands.js) and the
// chat's texts (src/services/jobs.js). No DB, no admin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchJobCommand, monthInText, JOBS } from '../../shared/jobCommands.js';
import { doneAnswer, statusAnswer, listAnswer, stillRunningAnswer, progressOf } from '../src/services/jobs.js';

const NOW = new Date('2027-01-02T12:00:00+02:00');

test('the owner\'s example and its variants start the employees job', () => {
  for (const t of ['אנא עדכן טבלת עובדים מהשיפט', 'תעדכן את טבלת העובדים מטאביט', 'עדכון רשימת העובדים מהשיפט בבקשה', 'please update the employees from the shift', 'תריץ את העובדים החדשים מטאביט'])
    assert.equal(matchJobCommand(t, JOBS, NOW)?.job.key, 'tabit_employees', t);
});

test('the specific job wins over the generic Tabit job; the generic one needs the Tabit word', () => {
  assert.equal(matchJobCommand('תמשוך את שעון טאביט של דצמבר', JOBS, NOW).job.key, 'tabit_shifts');
  assert.deepEqual(matchJobCommand('תמשוך את שעון טאביט של דצמבר', JOBS, NOW).params, { month: '2026-12' });
  assert.equal(matchJobCommand('עדכן את סידור העבודה מהשיפט', JOBS, NOW).job.key, 'tabit_rota');
  assert.equal(matchJobCommand('תעדכן את הטאביט', JOBS, NOW).job.key, 'tabit_all');
  assert.equal(matchJobCommand('תריץ את כל העדכונים של השיפט', JOBS, NOW).job.key, 'tabit_all');
  assert.equal(matchJobCommand('טען את ביקום', JOBS, NOW).job.key, 'beecomm');
  assert.equal(matchJobCommand('תריץ את בדיקת חשבוניות הדרייב מול הספרים', JOBS, NOW).job.key, 'drive_invoices');
  assert.deepEqual(matchJobCommand('עדכן את הטאביט', JOBS, NOW).params, {}, 'no month param for a job without a month');
});

test('no verb, or no job words → not a command (a question about employees stays a question)', () => {
  assert.equal(matchJobCommand('כמה עובדים יש ברעננה', JOBS, NOW), null);
  assert.equal(matchJobCommand('תציג לי את טבלת העובדים של דצמבר', JOBS, NOW), null, 'show = not an update verb');
  assert.equal(matchJobCommand('עדכן אותי מה קורה', JOBS, NOW), null, 'a verb with no job words');
  assert.equal(matchJobCommand('מה המכירות של דצמבר', JOBS, NOW), null);
  assert.equal(matchJobCommand('', JOBS, NOW), null);
});

test('status and list questions', () => {
  assert.deepEqual(matchJobCommand('מה מצב העדכון?', JOBS, NOW), { kind: 'status', job: null });
  assert.equal(matchJobCommand('מה הסטטוס של עדכון העובדים מהשיפט', JOBS, NOW).kind, 'status');
  assert.equal(matchJobCommand('מה הסטטוס של עדכון העובדים מהשיפט', JOBS, NOW).job.key, 'tabit_employees');
  assert.equal(matchJobCommand('נגמר העדכון של הטאביט?', JOBS, NOW).kind, 'status');
  assert.deepEqual(matchJobCommand('אילו עדכונים אפשר להריץ', JOBS, NOW), { kind: 'list' });
});

test('monthInText: ISO, 12/2026, Hebrew month names (a name without a year = the latest such month not after now)', () => {
  assert.equal(monthInText('שעון 2026-11', NOW), '2026-11');
  assert.equal(monthInText('שעון 11/2026', NOW), '2026-11');
  assert.equal(monthInText('שעון של דצמבר', NOW), '2026-12');
  assert.equal(monthInText('שעון של ינואר', NOW), '2027-01');
  assert.equal(monthInText('שעון של פברואר', NOW), '2026-02');
  assert.equal(monthInText('שעון של נובמבר 2025', NOW), '2025-11');
  assert.equal(monthInText('שעון', NOW), null);
});

const job = JOBS.find((j) => j.key === 'tabit_employees');
const run = { id: 'r1', key: 'tabit_employees', label: job.label, by: 'moti', startedAt: '2027-01-02T10:00:00.000Z', finishedAt: '2027-01-02T10:00:40.000Z', seconds: 40, state: 'done', ok: true, summary: 'רעננה: רשימת טאביט 67 פעילים (0 חדשים, 0 עודכנו); לטבלת העובדים נוספו 2: sara, Nabaraj Bist' };

test('the texts: done, failed, still running, status, list, progress', () => {
  assert.match(doneAnswer(run, job), /^✅ עדכון טבלת העובדים מהשיפט הסתיים \(40 שניות\)\.\n- רעננה: .*נוספו 2: sara, Nabaraj Bist/);
  assert.match(doneAnswer({ ...run, state: 'failed', ok: false, error: 'Tabit login failed' }, job), /^❌ .* נכשל אחרי 40 שניות: Tabit login failed/);
  assert.match(doneAnswer(run, job, 'en'), /^✅ .* finished in 40 s\./);
  assert.match(stillRunningAnswer({ ...run, seconds: null, startedAt: new Date(Date.now() - 200_000).toISOString() }, job), /עדיין רץ אחרי 3 דקות.*"מה מצב העדכון"/);
  const st = statusAnswer({ running: [{ ...run, state: 'running', seconds: null, startedAt: new Date(Date.now() - 30_000).toISOString() }], runs: [run] }, job);
  assert.match(st, /^⏳ .* רץ עכשיו מאז \d\d:\d\d \(30 שניות על ידי moti\)\.\nריצות אחרונות:\n- ✅ /);
  assert.match(statusAnswer({ running: [], runs: [] }, null), /^אף עדכון לא רץ כרגע\.\nאין ריצות/);
  const list = listAnswer(JOBS.map((j) => ({ ...j, running: false, lastRun: j.key === 'tabit_employees' ? run : null })));
  assert.match(list, /\| עדכון \| מה הוא עושה \| משך טיפוסי \| ריצה אחרונה \|/);
  assert.match(list, /\| עדכון טבלת העובדים מהשיפט \| .* \| 20–60 שניות \| ✅ 02\/01 \d\d:\d\d \|/);
  assert.match(list, /אנא עדכן טבלת עובדים מהשיפט/);
  const p = progressOf({ ...run, state: 'running' }, job);
  assert.equal(p.left.length, 1);
  assert.match(p.left[0], /^עדכון טבלת העובדים מהשיפט \(התחיל \d\d:\d\d\)$/);
  assert.equal(p.note, 'בדרך כלל 20–60 שניות');
});
