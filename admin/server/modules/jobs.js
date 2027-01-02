// The update jobs on demand (owner 2027-01-02: "I want to initiate a cron job / update process from the chat, e.g. 'אנא עדכן
// טבלת עובדים מהשיפט'"). The same functions the cron jobs call (the Tabit 06:30 run, the Beecomm loader, the 06:45 Drive
// invoice check) started from the Local Data API (/jobs/*, admin only) — Joya's chat recognizes the command
// (shared/jobCommands.js) and starts the job here. One run at a time per job group (the Tabit jobs share one group, so the
// chat cannot start "employees" while the 06:30 run or "all" is going); the last runs are kept in memory with a short Hebrew
// summary the chat prints. The cron's Tabit run goes through start("tabit_all") too, so the lock is shared.
import crypto from "crypto";
import { JOBS } from "../../../shared/jobCommands.js";

const KEEP = 8;
const MAX_MS = 20 * 60 * 1000; // a run longer than this is shown as failed (the functions cannot be killed in-process)
const err = (status, code, message) => Object.assign(new Error(message), { status, code });
const runs = new Map(); // key → [run, …] newest first
const current = new Map(); // group → run

const weekSunday = (d = new Date()) => {
  const il = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d) + "T12:00:00Z");
  il.setUTCDate(il.getUTCDate() - il.getUTCDay());
  return il.toISOString().slice(0, 10);
};
const nextSunday = (sunday) => {
  const d = new Date(`${sunday}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
};
const rests = (p) => (p?.branch ? [String(p.branch)] : null);

// the job's work: (params, ctx) → result (JSON). Dynamic imports: payroll.js / files.js / financeApi.js are heavy and import
// each other; nothing here is needed at load time.
export const IMPL = {
  tabit_shifts: async (p, ctx) => {
    const { fetchTabitShift, defaultTabitShiftMonths } = await import("./files.js");
    return fetchTabitShift({ months: p?.month ? [p.month] : defaultTabitShiftMonths(), rests: rests(p), by: ctx.by });
  },
  tabit_employees: async (p) => {
    const { syncTabitShiftEmployees } = await import("./payroll.js");
    return syncTabitShiftEmployees({ rests: rests(p) });
  },
  tabit_rota: async (p) => {
    const { fetchTabitRota } = await import("./files.js");
    const first = p?.weekStart || weekSunday();
    const out = [];
    for (const weekStart of p?.weekStart ? [first] : [first, nextSunday(first)]) out.push(...(await fetchTabitRota({ weekStart, rests: rests(p) })));
    return out;
  },
  tabit_all: async (p, ctx) => {
    const out = { shifts: null, employees: null, rota: null, errors: [] };
    for (const [k, key] of [["shifts", "tabit_shifts"], ["employees", "tabit_employees"], ["rota", "tabit_rota"]]) {
      try {
        out[k] = await IMPL[key](p, ctx);
        ctx.log?.(`[jobs] tabit_all ${k}: ${SUMMARY[key](out[k])}`);
      } catch (e) {
        out.errors.push({ step: k, error: e.message });
        ctx.log?.(`[jobs] tabit_all ${k} FAILED: ${e.message}`);
      }
    }
    return out;
  },
  beecomm: async (p, ctx) => {
    const beecommSync = await import("./beecommSync.js");
    return new Promise((resolve, reject) => {
      try {
        beecommSync.start({ by: ctx.by, onDone: (run) => resolve({ ok: run.ok, dates: run.dates, nothingToDo: run.nothingToDo, error: run.error, seconds: run.seconds, lastLine: run.lastLine }) });
      } catch (e) {
        reject(e);
      }
    });
  },
  drive_invoices: async () => {
    const { driveCheckAll } = await import("./financeApi.js");
    return driveCheckAll();
  },
};

const n = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const joinNames = (list, max = 12) => {
  const names = (list || []).map((x) => (typeof x === "string" ? x : x?.name)).filter(Boolean);
  return names.length > max ? `${names.slice(0, max).join(", ")} ועוד ${names.length - max}` : names.join(", ");
};
const HE_STATUS = { OK: "הושלם", PARTIAL: "הושלם חלקית", FAILED: "נכשל", DRY_RUN: "הרצת ניסיון" };

/** One short Hebrew line per job result — what the chat prints. */
export const SUMMARY = {
  tabit_shifts: (res) =>
    (res || [])
      .map((r) => `${r.month} ${r.branch}: ${HE_STATUS[r.status] || r.status}${r.error ? ` — ${r.error}` : ""}${r.result ? ` (${n(r.result.employees)} עובדים, ${n(r.result.shifts)} משמרות${n(r.result.shiftsWithoutClockOut) ? `, ${n(r.result.shiftsWithoutClockOut)} בלי יציאה` : ""})` : ""}`)
      .join("; ") || "לא נמשך דבר",
  tabit_employees: (res) =>
    (res || [])
      .map((r) => {
        if (r.error) return `${r.branch}: נכשל — ${r.error}`;
        const x = r.result || {};
        const a = x.employeesAdded || {};
        const parts = [`רשימת טאביט ${n(x.tabitEmployees)} פעילים (${n(x.inserted)} חדשים, ${n(x.updated)} עודכנו${x.conflicts?.length ? `, ${x.conflicts.length} קונפליקטים` : ""})`];
        if (x.phones) parts.push(`טלפונים: ${n(x.phones.updated)} עודכנו`);
        if (a.mode === "apply") parts.push(`לטבלת העובדים נוספו ${a.inserted?.length || 0}${a.inserted?.length ? `: ${joinNames(a.inserted)}` : ""}${a.reactivated?.length ? `; הופעלו מחדש: ${joinNames(a.reactivated)}` : ""}${a.conflicts?.length ? `; לבדיקה ידנית: ${joinNames(a.conflicts)}` : ""}${a.capped ? "; נעצר — יותר מדי חדשים בבת אחת" : ""}`);
        else if (a.mode === "off") parts.push("הוספת עובדים כבויה (TABIT_EMPLOYEE_ADD=0)");
        return `${r.branch}: ${parts.join("; ")}`;
      })
      .join(" | ") || "אין סניפים עם טאביט",
  tabit_rota: (res) => (res || []).map((r) => `שבוע ${r.weekStart} ${r.branch}: ${HE_STATUS[r.status] || r.status}${r.error ? ` — ${r.error}` : ""}${r.result ? ` (${Object.entries(r.result).filter(([, v]) => Number.isFinite(Number(v))).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`).join("; ") || "לא נמשך דבר",
  tabit_all: (res) => [`שעון — ${SUMMARY.tabit_shifts(res?.shifts)}`, `עובדים — ${SUMMARY.tabit_employees(res?.employees)}`, `סידור — ${SUMMARY.tabit_rota(res?.rota)}`, ...(res?.errors || []).map((e) => `${e.step} נכשל: ${e.error}`)].join("\n"),
  beecomm: (r) => (r?.ok ? (r.nothingToDo ? "ביקום כבר מעודכן" : `ביקום נטען ${r.dates?.from || "?"} → ${r.dates?.to || "?"} (${r.seconds || "?"} שניות)`) : `טעינת ביקום נכשלה: ${r?.error || r?.lastLine || "?"}`),
  drive_invoices: (res) => (res || []).map((r) => `${r.company}: ${r.status === "ok" ? `${Object.entries(r.counts || {}).map(([k, v]) => `${k} ${v}`).join(", ")}, ${n(r.flagged)} דגלים` : `נכשל — ${r.error}`}`).join("; ") || "הדרייב לא זמין או אין חברות",
};

const publicRun = (r) => (r ? { id: r.id, key: r.key, label: r.label, by: r.by, params: r.params, startedAt: r.startedAt, finishedAt: r.finishedAt, seconds: r.seconds, state: r.state, ok: r.ok, summary: r.summary, error: r.error, result: r.result } : null);
const latest = (key) => (runs.get(key) || [])[0] || null;
const jobOf = (key) => JOBS.find((j) => j.key === key);

/** The jobs with their state: [{ key, label, labelEn, what, params, typical, group, running, current, lastRun }]. */
export const list = () => JOBS.map((j) => ({ ...j, running: Boolean(current.get(j.group)) && current.get(j.group).key === j.key, groupBusy: current.get(j.group)?.key || null, lastRun: publicRun(latest(j.key)) }));

/** The runs of one job (or of all), newest first, and what is running now. */
export const state = (key = null) => {
  if (key && !jobOf(key)) throw err(404, "unknown_job", `unknown job ${key}`);
  const keys = key ? [key] : JOBS.map((j) => j.key);
  return {
    running: [...current.values()].filter((r) => keys.includes(r.key)).map(publicRun),
    runs: keys.flatMap((k) => runs.get(k) || []).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1)).map(publicRun),
  };
};

export const findRun = (id) => publicRun([...runs.values()].flat().find((r) => r.id === id) || null);

/**
 * Starts a job (404 unknown_job; 409 running when its group is busy). Returns the run at once (state running); onDone(run)
 * is called when it ends. by = who asked (the chat user's e-mail, "cron").
 */
export function start(key, { params = {}, by = null, onDone = null, log = console.log } = {}) {
  const job = jobOf(key);
  if (!job) throw err(404, "unknown_job", `unknown job ${key}`);
  const busy = current.get(job.group);
  if (busy) throw err(409, "running", `${busy.label} started at ${busy.startedAt} by ${busy.by || "?"} is still running`);
  const run = { id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`, key, label: job.label, by, params: params || {}, startedAt: new Date().toISOString(), finishedAt: null, seconds: null, state: "running", ok: null, summary: null, error: null, result: null };
  current.set(job.group, run);
  const list0 = runs.get(key) || [];
  runs.set(key, [run, ...list0].slice(0, KEEP));
  const t0 = Date.now();
  const timer = setTimeout(() => {
    if (run.state !== "running") return;
    run.state = "failed";
    run.error = `no end after ${MAX_MS / 60000} minutes`;
    if (current.get(job.group) === run) current.delete(job.group);
  }, MAX_MS);
  timer.unref?.(); // never keeps the process alive (tests, the CLI)
  const finish = (ok, result, error) => {
    clearTimeout(timer);
    if (run.state !== "running") return; // timed out already
    run.finishedAt = new Date().toISOString();
    run.seconds = Math.round((Date.now() - t0) / 1000);
    run.state = ok ? "done" : "failed";
    run.ok = ok;
    run.error = error || null;
    run.result = result ?? null;
    try {
      run.summary = ok ? SUMMARY[key](result) : `נכשל: ${error}`;
    } catch (e) {
      run.summary = ok ? "הושלם" : `נכשל: ${error}`;
    }
    if (current.get(job.group) === run) current.delete(job.group);
    log(`[jobs] ${key} ${run.state} in ${run.seconds}s (by ${by || "?"}): ${String(run.summary).replace(/\n/g, " / ")}`);
    if (onDone) {
      try {
        onDone(publicRun(run));
      } catch (e) {
        console.error(`[jobs] ${key} onDone: ${e.message}`);
      }
    }
  };
  log(`[jobs] ${key} started by ${by || "?"} ${Object.keys(run.params).length ? JSON.stringify(run.params) : ""}`);
  Promise.resolve()
    .then(() => IMPL[key](run.params, { by, log }))
    .then((result) => finish(true, result, null))
    .catch((e) => finish(false, null, e.message || String(e)));
  return publicRun(run);
}
