// The update jobs on demand (admin/server/modules/jobs.js): the Hebrew summaries and the one-at-a-time lock, with stubbed work.
// No DB, no Tabit — every job's work is STUBBED before it is started (the real functions write the production DB):
//   node --test scripts/test_jobs.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPL, SUMMARY, start, state, list, findRun } from "../admin/server/modules/jobs.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("summaries: the employee sync with the new employees, the clock fetch, the rota, Beecomm, the Drive check", () => {
  const emp = [{ rest: "r1", branch: "רעננה", status: "OK", result: { tabitEmployees: 67, inserted: 0, updated: 1, unchanged: 64, conflicts: [], errors: [], phones: { updated: 2 }, employeesAdded: { mode: "apply", inserted: [{ name: "sara" }, { name: "Nabaraj Bist" }], reactivated: [], conflicts: [{ name: "יוסי לוי", reason: "several_matches" }], capped: false } } }];
  assert.equal(SUMMARY.tabit_employees(emp), "רעננה: רשימת טאביט 67 פעילים (0 חדשים, 1 עודכנו); טלפונים: 2 עודכנו; לטבלת העובדים נוספו 2: sara, Nabaraj Bist; לבדיקה ידנית: יוסי לוי");
  assert.equal(SUMMARY.tabit_employees([{ branch: "רעננה", status: "FAILED", error: "Tabit login: no session cookie" }]), "רעננה: נכשל — Tabit login: no session cookie");
  assert.equal(SUMMARY.tabit_employees([{ branch: "x", result: { tabitEmployees: 3, employeesAdded: { mode: "off" } } }]), "x: רשימת טאביט 3 פעילים (0 חדשים, 0 עודכנו); הוספת עובדים כבויה (TABIT_EMPLOYEE_ADD=0)");
  assert.equal(SUMMARY.tabit_shifts([{ month: "2026-12", branch: "רעננה", status: "OK", result: { employees: 33, shifts: 237, shiftsWithoutClockOut: 2 } }]), "2026-12 רעננה: הושלם (33 עובדים, 237 משמרות, 2 בלי יציאה)");
  assert.equal(SUMMARY.tabit_rota([{ weekStart: "2027-01-03", branch: "רעננה", status: "OK", result: { slots: 120, inserted: 120 } }]), "שבוע 2027-01-03 רעננה: הושלם (slots 120, inserted 120)");
  assert.equal(SUMMARY.beecomm({ ok: true, dates: { from: "2026-12-30", to: "2027-01-01" }, seconds: 52 }), "ביקום נטען 2026-12-30 → 2027-01-01 (52 שניות)");
  assert.equal(SUMMARY.beecomm({ ok: true, nothingToDo: true }), "ביקום כבר מעודכן");
  assert.equal(SUMMARY.drive_invoices([{ company: "pastalina", status: "ok", counts: { matched: 10, unmatched: 2 }, flagged: 3 }]), "pastalina: matched 10, unmatched 2, 3 דגלים");
  assert.match(SUMMARY.tabit_all({ shifts: [], employees: [], rota: [], errors: [{ step: "rota", error: "boom" }] }), /^שעון — לא נמשך דבר\nעובדים — אין סניפים עם טאביט\nסידור — לא נמשך דבר\nrota נכשל: boom$/);
});

test("start: unknown job 404; one run at a time per group (409); the run ends with a summary; state and list show it", async () => {
  assert.throws(() => start("nope"), (e) => e.status === 404 && e.code === "unknown_job");
  let release;
  IMPL.tabit_employees = () => new Promise((r) => (release = r));
  const run = start("tabit_employees", { by: "test", log: () => {} });
  assert.equal(run.state, "running");
  await wait(0); // the work starts on a microtask — the stub has been called now
  assert.throws(() => start("tabit_employees", { log: () => {} }), (e) => e.status === 409 && e.code === "running");
  assert.throws(() => start("tabit_all", { log: () => {} }), (e) => e.status === 409, "the Tabit jobs share one lock");
  assert.equal(list().find((j) => j.key === "tabit_employees").running, true);
  assert.equal(list().find((j) => j.key === "tabit_shifts").groupBusy, "tabit_employees");
  const done = new Promise((r) => {
    const t = setInterval(() => {
      const x = findRun(run.id);
      if (x && x.state !== "running") {
        clearInterval(t);
        r(x);
      }
    }, 5);
  });
  release([{ branch: "רעננה", status: "OK", result: { tabitEmployees: 1, inserted: 1, updated: 0, employeesAdded: { mode: "apply", inserted: [{ name: "דנה כהן" }], reactivated: [], conflicts: [] } } }]);
  const fin = await done;
  assert.equal(fin.state, "done");
  assert.equal(fin.summary, "רעננה: רשימת טאביט 1 פעילים (1 חדשים, 0 עודכנו); לטבלת העובדים נוספו 1: דנה כהן");
  assert.equal(state("tabit_employees").runs[0].id, run.id);
  assert.equal(state().running.length, 0);
  // a failure is a failed run with the error, and the lock is free again
  IMPL.tabit_employees = async () => {
    throw new Error("Tabit down");
  };
  const r2 = start("tabit_employees", { log: () => {} });
  await wait(20);
  assert.equal(findRun(r2.id).state, "failed");
  assert.equal(findRun(r2.id).summary, "נכשל: Tabit down");
  assert.equal(findRun(r2.id).error, "Tabit down");
  // the lock is per group: after the failed run another Tabit job may start (stubbed — never the real fetch in a test)
  IMPL.tabit_shifts = async () => [];
  const r3 = start("tabit_shifts", { log: () => {} });
  await wait(20);
  assert.equal(findRun(r3.id).state, "done");
});
