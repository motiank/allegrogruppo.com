// Test for the Tabit Shift API report → tabit_shifts rows (admin/server/uploads/tabitShift.js).
//
//   $ node scripts/test_tabit_shift.js
//
// Feeds reportToParsed a report shaped like the real /api/report/ JSON (blocks _0.._3, ISO times with
// +03:00, a shift past midnight, one without a clock-out) and merges two apps (Raanana kitchen + floor).
// No network, no DB.

import assert from "node:assert/strict";
import { reportToParsed, mergeParsed, nextMonth, reportPeople } from "../admin/server/uploads/tabitShift.js";
import { defaultTabitShiftMonths } from "../admin/server/modules/files.js";

const emp = (id, name, data) => ({ header: { headline: "דוח מפורט", employee: { id, name } }, headers: [], data, summary: [] });

const kitchen = {
  data: [
    emp(1, "Musa Diomande", [
      { day: "ג'", date: "2026-09-01", role_0: "טבח", start_0: "2026-09-01T08:59:00+03:00", end_0: "2026-09-01T17:51:00+03:00", notes_0: "", day_100: 8.5 },
      // past midnight, and a second block the same day without a clock-out
      { day: "ד'", date: "2026-09-02", role_0: "טבח", start_0: "2026-09-02T18:00:00+03:00", end_0: "2026-09-03T01:30:00+03:00", notes_0: " late ", role_1: "שוטף", start_1: "2026-09-02T07:00:00+03:00", end_1: "" },
      { day: "ה'", date: "2026-09-03", role_0: "", start_0: "", end_0: "", absence_0: "" },
      { class: "total", date: "סיכום" },
    ]),
    emp(2, "Shared Worker", [{ date: "2026-09-05", role_0: "טבח", start_0: "2026-09-05T10:00:00+03:00", end_0: "2026-09-05T15:00:00+03:00" }]),
    // a 2-month report has a second entry per employee: October's days are not September's
    emp(1, "Musa Diomande", [{ date: "2026-10-01", role_0: "טבח", start_0: "2026-10-01T09:00:00+03:00", end_0: "2026-10-01T17:00:00+03:00" }]),
  ],
};
const floor = {
  data: [
    // the same person in both apps: the floor shift is added, the same pair is kept once
    emp(9, "Shared Worker", [
      { date: "2026-09-05", role_0: "מלצר", start_0: "2026-09-05T18:00:00+03:00", end_0: "2026-09-05T23:00:00+03:00" },
      { date: "2026-09-05", role_0: "טבח", start_0: "2026-09-05T10:00:00+03:00", end_0: "2026-09-05T15:00:00+03:00" },
    ]),
    emp(3, "דנה כהן", [{ date: "2026-09-04", role_3: "מארחת", start_3: "2026-09-04T12:00:00Z", end_3: "2026-09-04T20:00:00Z" }]),
    // Tabit's own repeats: same day and clock-in, a role row + a בלת"מ row
    emp(5, "Repeat One", [
      { date: "2026-09-08", role_0: "מלצר", start_0: "2026-09-08T17:55:00+03:00", end_0: "2026-09-08T22:15:00+03:00", role_1: 'בלת"מ', start_1: "2026-09-08T17:55:00+03:00", end_1: "" },
      { date: "2026-09-10", role_0: 'בלת"מ', start_0: "2026-09-10T17:06:00+03:00", end_0: "2026-09-10T22:42:00+03:00", role_1: "מארחת", start_1: "2026-09-10T17:06:00+03:00", end_1: "2026-09-10T22:41:00+03:00" },
      { date: "2026-09-18", role_0: "מארחת", start_0: "2026-09-18T11:30:00+03:00", end_0: "", role_1: 'בלת"מ', start_1: "2026-09-18T11:30:00+03:00", end_1: "2026-09-18T16:32:00+03:00" },
    ]),
    emp(4, "", []),
  ],
};

const k = reportToParsed(kitchen, "2026-09");
assert.equal(k.month, "2026-09");
assert.equal(k.employees.length, 2, "one employee's entries become one");
const musa = k.employees.find((e) => e.name === "Musa Diomande");
assert.deepEqual(musa.shifts, [
  { work_date: "2026-09-01", block_no: 1, role: "טבח", clock_in: "2026-09-01 08:59:00", clock_out: "2026-09-01 17:51:00", note: null },
  { work_date: "2026-09-02", block_no: 1, role: "טבח", clock_in: "2026-09-02 18:00:00", clock_out: "2026-09-03 01:30:00", note: "late" },
  { work_date: "2026-09-02", block_no: 2, role: "שוטף", clock_in: "2026-09-02 07:00:00", clock_out: null, note: null },
]);
assert.equal(musa.clockId, null);

const f = reportToParsed(floor, "2026-09");
assert.equal(f.skipped.length, 1, "an entry without a name is skipped");
// a UTC time is turned into restaurant time; block _3 → block_no 4
assert.deepEqual(f.employees.find((e) => e.name === "דנה כהן").shifts[0], {
  work_date: "2026-09-04", block_no: 4, role: "מארחת", clock_in: "2026-09-04 15:00:00", clock_out: "2026-09-04 23:00:00", note: null,
});

const m = mergeParsed([k, f]);
assert.equal(m.month, "2026-09");
assert.deepEqual(m.employees.map((e) => e.name).sort(), ["Musa Diomande", "Repeat One", "Shared Worker", "דנה כהן"]);
// one row per day: the one with a clock-out, then the real role over בלת"מ
assert.deepEqual(m.employees.find((e) => e.name === "Repeat One").shifts.map((s) => [s.work_date, s.block_no, s.role, s.clock_out]), [
  ["2026-09-08", 1, "מלצר", "2026-09-08 22:15:00"],
  ["2026-09-10", 1, "מארחת", "2026-09-10 22:41:00"],
  ["2026-09-18", 1, 'בלת"מ', "2026-09-18 16:32:00"],
]);
const shared = m.employees.find((e) => e.name === "Shared Worker").shifts;
assert.deepEqual(shared.map((s) => [s.block_no, s.role, s.clock_in]), [
  [1, "טבח", "2026-09-05 10:00:00"],
  [2, "מלצר", "2026-09-05 18:00:00"],
]);
// renumbered by clock-in: the 07:00 block comes first on 2 Sep
assert.deepEqual(m.employees.find((e) => e.name === "Musa Diomande").shifts.filter((s) => s.work_date === "2026-09-02").map((s) => [s.block_no, s.role]), [
  [1, "שוטף"],
  [2, "טבח"],
]);
assert.equal(m.employees.find((e) => e.name === "דנה כהן").shifts[0].block_no, 1);
assert.equal(m.skipped.length, 1);

assert.equal(nextMonth("2026-09"), "2026-10");
assert.equal(nextMonth("2026-12"), "2027-01");
assert.deepEqual(defaultTabitShiftMonths(new Date("2026-10-24T09:00:00Z")), ["2026-10"]);
assert.deepEqual(defaultTabitShiftMonths(new Date("2026-11-03T09:00:00Z")), ["2026-10", "2026-11"]);
assert.deepEqual(defaultTabitShiftMonths(new Date("2027-01-02T09:00:00Z")), ["2026-12", "2027-01"]);

// reportPeople: Tabit's own totals and error days per person (owner 2027-01-02: the chat's 108.19 h vs Tabit's 131.20 —
// Tabit counts a day punched twice twice and a day with exits only as 0)
const withSummary = {
  data: [
    {
      header: { employee: { id: 7, name: "אריק קוגן" } },
      data: [
        { date: "2026-12-20", role_0: 'בלת"מ', start_0: "2026-12-20T11:15:00+02:00", end_0: "2026-12-20T22:27:00+02:00", day_100: 10, day_150: 1.2, total: 11.2 },
        { class: "danger", error_code: "overlap", date: "2026-12-22", role_0: 'בלת"מ', start_0: "2026-12-22T10:55:00+02:00", end_0: "2026-12-22T22:50:00+02:00", role_1: 'בלת"מ', start_1: "2026-12-22T10:55:00+02:00", end_1: "2026-12-22T22:50:00+02:00", day_100: 10, day_150: 13.83, total: 23.83 },
        { class: "danger", error_code: "no_in", date: "2026-12-25", role_0: 'בלת"מ', start_0: null, end_0: "2026-12-25T16:26:00+02:00" },
        { class: "danger", error_code: "no_out", date: "2026-12-26", role_0: 'בלת"מ', start_0: "2026-12-26T10:24:00+02:00", end_0: null },
        { date: "2027-01-02", role_0: 'בלת"מ', start_0: "2027-01-02T10:00:00+02:00", end_0: "2027-01-02T14:00:00+02:00", day_100: 4, total: 4 },
      ],
      summary: [
        { class: "active", title: 'בלת"מ summary', day_100: 20, day_150: 15.03, total: 35.03 },
        { class: "info", title: "General summary", day_100: 20, day_150: 15.03, holiday_100: 6.7333, total: 41.77, total_days: 3, total_shifts: 5 },
      ],
    },
    { header: { employee: { id: 8, name: "" } }, data: [], summary: [] },
  ],
};
assert.deepEqual(reportPeople(withSummary, "4212", "2026-12"), [
  {
    name: "אריק קוגן",
    app: 4212,
    hours: 41.77,
    days: 3,
    shifts: 5,
    split: { day_100: 20, day_150: 15.03, holiday_100: 6.73 },
    issues: { overlap: 1, noEntry: 1, noExit: 1 },
    overlapDates: ["2026-12-22"],
    noEntryDates: ["2026-12-25"],
    noExitDates: ["2026-12-26"],
  },
]);
// a report with no General summary: the hours are unknown, the days are counted from the rows
assert.deepEqual(reportPeople({ data: [{ header: { employee: { name: "x" } }, data: [{ date: "2026-12-01", total: 5 }], summary: [] }] }, 1).map((p) => [p.hours, p.days]), [[null, 1]]);

console.log("test_tabit_shift: OK");
