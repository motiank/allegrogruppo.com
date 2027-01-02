// The update jobs from the chat (owner 2027-01-02: "I want to initiate a cron job / update process from the chat, e.g. 'אנא עדכן
// טבלת עובדים מהשיפט'"). The admin runs the jobs (admin/server/modules/jobs.js, Local Data API /jobs/*, admin rights in the
// X-Joya-* headers); the shared list and the command words are in shared/jobCommands.js. Here: thin pass-throughs for the API and
// the Hebrew / English texts the chat prints (the list, a run's state, the result). Joya keeps nothing; `ask` (ai.js) recognizes
// the command, starts the job, keeps the request THINKING with progress while it runs, and writes the summary when it ends.
import { admin } from './bankSync.js';
import { clearCache as clearAllegroCache } from '../../lib/allegro.js';

export const JOB_WAIT_MS = 270_000; // how long the chat waits for the job before answering "still running" (the row's stale limit is 6 min)
export const JOB_POLL_MS = 3_000;

export async function list(access) {
  return (await admin('/jobs', { access, timeout: 20_000 })).data || [];
}
export async function state(access, key = null) {
  return (await admin(`/jobs/state${key ? `?key=${encodeURIComponent(key)}` : ''}`, { access, timeout: 20_000 })).data || { running: [], runs: [] };
}
export async function start(access, key, params = {}) {
  const run = (await admin(`/jobs/${encodeURIComponent(key)}/run`, { method: 'POST', access, json: params || {}, timeout: 20_000 })).data;
  return run;
}
/** A finished run changed the admin's tables: the 5-minute source cache is dropped so the next question sees them. */
export const afterRun = (run) => {
  if (run && run.state === 'done') clearAllegroCache();
};

// ── texts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TZ = 'Asia/Jerusalem';
const hhmm = (iso) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const ddmm = (iso) => (iso ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(new Date(iso)) : '');
const secs = (run) => (run?.seconds != null ? run.seconds : run?.startedAt ? Math.round((Date.now() - new Date(run.startedAt).getTime()) / 1000) : null);
const dur = (s, lang) => (s == null ? '' : lang === 'en' ? (s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`) : s >= 90 ? `${Math.round(s / 60)} דקות` : `${s} שניות`);
const bullets = (summary) => String(summary || '').split('\n').filter(Boolean).map((l) => `- ${l}`).join('\n');
const who = (by, lang) => (by ? (lang === 'en' ? ` by ${by}` : ` על ידי ${by}`) : '');

/** "⏳ <label> started…" is not printed: the chat shows the progress. When the run ends: */
export const doneAnswer = (run, job, lang = 'he') => {
  const label = job?.label || run?.label || run?.key;
  if (run?.state === 'done')
    return lang === 'en' ? `✅ ${label} finished in ${dur(run.seconds, lang)}.\n${bullets(run.summary)}` : `✅ ${label} הסתיים (${dur(run.seconds, lang)}).\n${bullets(run.summary)}`;
  return lang === 'en' ? `❌ ${label} failed after ${dur(run?.seconds, lang)}: ${run?.error || '?'}` : `❌ ${label} נכשל אחרי ${dur(run?.seconds, lang)}: ${run?.error || '?'}`;
};

export const stillRunningAnswer = (run, job, lang = 'he') => {
  const label = job?.label || run?.label || run?.key;
  return lang === 'en'
    ? `⏳ ${label} is still running after ${dur(secs(run), lang)}. It goes on in the background; ask "what is the status of the update" for the result.`
    : `⏳ ${label} עדיין רץ אחרי ${dur(secs(run), lang)}. הוא ממשיך ברקע; כשתרצה, שאל "מה מצב העדכון" לתוצאה.`;
};

export const haltedAnswer = (run, job, lang = 'he') => {
  const label = job?.label || run?.label || run?.key;
  return lang === 'en' ? `You stopped waiting; ${label} goes on in the background. Ask "what is the status of the update" for the result.` : `הפסקת את ההמתנה; ${label} ממשיך ברקע. שאל "מה מצב העדכון" לתוצאה.`;
};

export const busyAnswer = (job, message, lang = 'he') =>
  lang === 'en' ? `⏳ ${job.label} cannot start: ${message}. Ask "what is the status of the update" when it ends.` : `⏳ ${job.label} לא יכול להתחיל עכשיו: ${message}. שאל "מה מצב העדכון" כשיסתיים.`;

export const startFailedAnswer = (job, message, lang = 'he') => (lang === 'en' ? `❌ ${job.label} did not start: ${message}` : `❌ ${job.label} לא התחיל: ${message}`);

/** "מה מצב העדכון?" → what runs now and the last runs (of one job, or of all). */
export const statusAnswer = (st, job, lang = 'he') => {
  const running = st?.running || [];
  const runs = (st?.runs || []).filter((r) => r.state !== 'running').slice(0, job ? 3 : 6);
  const out = [];
  for (const r of running) out.push(lang === 'en' ? `⏳ ${r.label} is running since ${hhmm(r.startedAt)} (${dur(secs(r), lang)}${who(r.by, lang)}).` : `⏳ ${r.label} רץ עכשיו מאז ${hhmm(r.startedAt)} (${dur(secs(r), lang)}${who(r.by, lang)}).`);
  if (!running.length) out.push(lang === 'en' ? (job ? `${job.label} is not running now.` : 'No update is running now.') : job ? `${job.label} לא רץ כרגע.` : 'אף עדכון לא רץ כרגע.');
  if (runs.length) {
    out.push(lang === 'en' ? 'Last runs:' : 'ריצות אחרונות:');
    for (const r of runs) out.push(`- ${r.state === 'done' ? '✅' : '❌'} ${r.label} — ${ddmm(r.startedAt)} ${hhmm(r.startedAt)}${who(r.by, lang)}, ${dur(r.seconds, lang)}: ${String(r.summary || r.error || '').replace(/\n/g, ' / ')}`);
  } else out.push(lang === 'en' ? 'No run since the server started.' : 'אין ריצות מאז שהשרת עלה (הריצות נשמרות בזיכרון בלבד).');
  return out.join('\n');
};

/** "אילו עדכונים אפשר להריץ?" → the table of jobs. */
export const listAnswer = (jobs, lang = 'he') => {
  const head = lang === 'en' ? '| Update | What it does | Typical time | Last run |\n|---|---|---|---|' : '| עדכון | מה הוא עושה | משך טיפוסי | ריצה אחרונה |\n|---|---|---|---|';
  const rows = (jobs || []).map((j) => {
    const last = j.lastRun ? `${j.lastRun.state === 'done' ? '✅' : j.lastRun.state === 'running' ? '⏳' : '❌'} ${ddmm(j.lastRun.startedAt)} ${hhmm(j.lastRun.startedAt)}` : lang === 'en' ? 'none yet' : 'עוד לא';
    return `| ${lang === 'en' ? j.labelEn : j.label}${j.running ? ' ⏳' : ''} | ${j.what} | ${j.typical || ''} | ${last} |`;
  });
  const tail = lang === 'en' ? 'To run one, write for example: "please update the employees table from the Shift" or "run the Tabit clock for December".' : 'כדי להריץ, כתוב למשל: "אנא עדכן טבלת עובדים מהשיפט" או "תמשוך את שעון טאביט של דצמבר".';
  return [head, ...rows, '', tail].join('\n');
};

/** The chat's progress lines while a job runs. */
export const progressOf = (run, job, lang = 'he') => ({
  stage: 'job',
  done: [],
  left: [lang === 'en' ? `${job?.labelEn || run.label} (started ${hhmm(run.startedAt)})` : `${job?.label || run.label} (התחיל ${hhmm(run.startedAt)})`],
  note: job?.typical ? (lang === 'en' ? `usually ${job.typical}` : `בדרך כלל ${job.typical}`) : null,
  elapsedMs: run?.startedAt ? Date.now() - new Date(run.startedAt).getTime() : null,
});
