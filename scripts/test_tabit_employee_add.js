// New employees from Tabit Shift → employees (admin/server/modules/tabitEmployees.js), the pure parts. No DB, no network:
//   node --test scripts/test_tabit_employee_add.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { punchedPeople, planEmployeeAdds, normName, MAX_ADDS_PER_RUN } from "../admin/server/modules/tabitEmployees.js";
import { employeesToRoster } from "../admin/server/uploads/tabitShift.js";

const entry = (id, name, rows) => ({ header: { employee: { id, name } }, data: rows, summary: [] });
const report = {
  data: [
    entry(101, "Nabaraj Bist", [{ date: "2026-12-03", role_0: 'בלת"מ', start_0: "2026-12-03T10:00:00+03:00", end_0: "2026-12-03T18:00:00+03:00" }]),
    entry(102, "דנה כהן", [{ date: "2026-12-05", role_0: "מלצר", start_0: "2026-12-05T18:00:00+03:00", end_0: null }]), // an exit missing still counts
    entry(103, "יוסי לוי", [{ date: "2026-12-06", role_0: "מלצר" }]), // a planned day without a punch
    entry(104, "רונית בר", []), // in the report, no rows at all
    entry(105, "אלון גל", [{ date: "2026-11-30", role_0: "טבח", start_0: "2026-11-30T10:00:00+03:00", end_0: "2026-11-30T14:00:00+03:00" }]), // another month
  ],
};

test("punchedPeople: a clock in or out in the months = punched; a planned day, an empty entry or another month are not", () => {
  const p = punchedPeople([{ app: 4212, report }], ["2026-12"]);
  assert.deepEqual([...p.values()].map((x) => [x.tabitId, x.name, x.punched]), [
    [101, "Nabaraj Bist", true],
    [102, "דנה כהן", true],
    [103, "יוסי לוי", false],
    [104, "רונית בר", false],
    [105, "אלון גל", false],
  ]);
  assert.equal(punchedPeople([{ app: 4212, report }], null).get(105).punched, true, "no month filter: every month counts");
});

const roster = (list) => list.map((r) => ({ active: true, first_name_raw: r.first, family_name_raw: r.family, first_name: r.first, family_name: r.family, phone: r.phone || null, clock_id: r.clock || null, tabit_id: r.id }));
const punched = punchedPeople([{ app: 4212, report }], ["2026-12"]);

test("planEmployeeAdds: only a punched, active, unmatched person is added, with the report's name", () => {
  const plan = planEmployeeAdds({
    roster: roster([
      { id: 101, first: "Nabaraj", family: "Bist", phone: "0501111111", clock: "814" },
      { id: 103, first: "יוסי", family: "לוי" },
      { id: 104, first: "רונית", family: "בר" },
      { id: 999, first: "מי", family: "שעזב" }, // not in any report
    ]),
    punched,
    existing: [],
  });
  assert.deepEqual(plan.insert, [{ tabitId: 101, name: "Nabaraj Bist", phone: "0501111111", clockId: "814", alsoIn: [] }]);
  assert.equal(plan.notPunched, 3);
  assert.deepEqual([plan.reactivate, plan.conflicts, plan.matched, plan.capped], [[], [], 0, false]);
});

test("planEmployeeAdds: an inactive Tabit row is ignored; a person who left is never added", () => {
  const rows = roster([{ id: 101, first: "Nabaraj", family: "Bist" }]);
  rows[0].active = false;
  assert.deepEqual(planEmployeeAdds({ roster: rows, punched, existing: [] }).insert, []);
});

test("planEmployeeAdds: matches by the normalized name in either order, by the phone digits only when no name matches", () => {
  const rows = roster([
    { id: 101, first: "Nabaraj", family: "Bist", phone: "050-111-1111" },
    { id: 102, first: "דנה", family: "כהן - מלצרית", phone: "0502222222" },
  ]);
  const byName = planEmployeeAdds({ roster: rows, punched, existing: [{ employee_id: 1, name: "Bist  Nabaraj", phone: null, active: 1, duplicate: null }] });
  assert.equal(byName.matched, 1, "family first, double space");
  assert.deepEqual(byName.insert.map((c) => c.name), ["דנה כהן"], "the report name (no role suffix) is the stored name");
  const byPhone = planEmployeeAdds({ roster: rows, punched, existing: [{ employee_id: 2, name: "נבראג׳", phone: "0501111111", active: 1, duplicate: null }] });
  assert.equal(byPhone.matched, 1, "another spelling, same phone");
  assert.deepEqual(byPhone.insert.map((c) => c.name), ["דנה כהן"]);
  // the phone sits on another row of the branch (attachRosterPhones matched the first name alone): the name match wins, no conflict
  const phoneElsewhere = planEmployeeAdds({
    roster: rows,
    punched,
    existing: [
      { employee_id: 1, name: "Nabaraj Bist", phone: null, active: 1, duplicate: null },
      { employee_id: 2, name: "Nabaraj", phone: "0501111111", active: 1, duplicate: null },
    ],
  });
  assert.deepEqual([phoneElsewhere.matched, phoneElsewhere.conflicts], [1, []]);
});

test("planEmployeeAdds: an inactive match is reactivated, a duplicate row is a plain match, two matches are a conflict", () => {
  const rows = roster([{ id: 101, first: "Nabaraj", family: "Bist", phone: "0501111111" }]);
  const inactive = planEmployeeAdds({ roster: rows, punched, existing: [{ employee_id: 1, name: "Nabaraj Bist", phone: null, active: 0, duplicate: null }] });
  assert.deepEqual(inactive.reactivate, [{ employee_id: 1, name: "Nabaraj Bist", tabitId: 101 }]);
  assert.deepEqual(inactive.insert, []);
  const dup = planEmployeeAdds({ roster: rows, punched, existing: [{ employee_id: 1, name: "Nabaraj Bist", phone: null, active: 0, duplicate: 7 }] });
  assert.deepEqual([dup.matched, dup.reactivate, dup.insert], [1, [], []]);
  const two = planEmployeeAdds({
    roster: rows,
    punched,
    existing: [
      { employee_id: 1, name: "Nabaraj Bist", phone: null, active: 1, duplicate: null },
      { employee_id: 2, name: "Bist Nabaraj", phone: null, active: 1, duplicate: null },
    ],
  });
  assert.equal(two.conflicts.length, 1);
  assert.equal(two.conflicts[0].reason, "several_matches");
  assert.deepEqual(two.conflicts[0].matches.map((m) => m.employee_id), [1, 2]);
  assert.deepEqual(two.insert, []);
});

test("planEmployeeAdds: two Tabit people with one name are a conflict; a person in another branch is added and flagged; the cap", () => {
  const twin = punchedPeople([{ app: 1, report: { data: [entry(201, "יוסי לוי", [{ date: "2026-12-01", start_0: "x" }]), entry(202, "יוסי  לוי", [{ date: "2026-12-02", start_0: "x" }])] } }], ["2026-12"]);
  const plan = planEmployeeAdds({ roster: roster([{ id: 201, first: "יוסי", family: "לוי" }, { id: 202, first: "יוסי", family: "לוי" }]), punched: twin, existing: [] });
  assert.deepEqual(plan.insert, []);
  assert.equal(plan.conflicts[0].reason, "same_name_in_tabit");

  const elsewhere = planEmployeeAdds({ roster: roster([{ id: 101, first: "Nabaraj", family: "Bist" }]), punched, existing: [], elsewhere: [{ rest: "other", name: "Nabaraj Bist" }] });
  assert.deepEqual(elsewhere.insert[0].alsoIn, ["other"]);

  const many = { data: Array.from({ length: MAX_ADDS_PER_RUN + 1 }, (_, i) => entry(300 + i, `עובד ${i}`, [{ date: "2026-12-01", start_0: "x" }])) };
  const capped = planEmployeeAdds({ roster: roster(many.data.map((e, i) => ({ id: 300 + i, first: "עובד", family: String(i) }))), punched: punchedPeople([{ app: 1, report: many }], ["2026-12"]), existing: [] });
  assert.equal(capped.capped, true);
  assert.equal(capped.insert.length, MAX_ADDS_PER_RUN + 1, "the plan is kept for the report; the writer adds nothing when capped");
});

test("planEmployeeAdds is idempotent: a second run with the inserted rows present adds nothing", () => {
  const rows = roster([{ id: 101, first: "Nabaraj", family: "Bist", phone: "0501111111" }, { id: 102, first: "דנה", family: "כהן" }]);
  const first = planEmployeeAdds({ roster: rows, punched, existing: [] });
  assert.equal(first.insert.length, 2);
  const existing = first.insert.map((c, i) => ({ employee_id: i + 1, name: c.name, phone: c.phone, active: 1, duplicate: null }));
  const second = planEmployeeAdds({ roster: rows, punched, existing });
  assert.deepEqual([second.insert, second.reactivate, second.conflicts, second.matched], [[], [], [], 2]);
});

test("employeesToRoster carries Tabit's employee id; normName strips the marks", () => {
  const [r] = employeesToRoster([{ id: 101, user: { username: "u1", first_name: "*Nabaraj", last_name: "Bist - טבח", phone_number: "050-111 1111", clock_id: 814, is_active: true, is_deleted: false } }]);
  assert.equal(r.tabit_id, 101);
  assert.equal(r.first_name, "Nabaraj");
  assert.equal(r.family_name, "Bist");
  assert.equal(normName("  דנה‏  כהן׳ "), "דנה כהן");
});
