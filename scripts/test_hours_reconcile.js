// The rule when testing hours (owner 2027-01-02): the payroll's hours by rate must settle with Tabit's final report —
// shared/hoursReconcile.js. No network, no DB.
//
//   $ node scripts/test_hours_reconcile.js

import assert from "node:assert/strict";
import { tabitFinal, addTabitFinal, reconcileHours, reconcileSummary } from "../shared/hoursReconcile.js";

// Tabit's General summary of sara, Raanana kitchen, December 2026 (the real figures of chat #625's check)
const sara = tabitFinal({ split: { day_100: 136.32, day_150: 48.9, holiday_100: 29.37 }, hours: 214.58, days: 16, shifts: 17 });
assert.deepEqual(sara, { h100: 136.32, h125: 0, h150: 48.9, shabbat: 0, holiday: 29.37, rest: 29.37, total: 214.58, days: 16, shifts: 17 });

// ours after 7.5 h of breaks off the 100%, חג inside the 150% → settles
const ok = reconcileHours({ h100: 128.82, h125: 0, h150: 78.27, rest150: 29.37, total: 207.09, breaks: 7.5 }, sara);
assert.equal(ok.ok, true, JSON.stringify(ok.gaps));
assert.equal(ok.off100, 7.5);
assert.equal(ok.off150, 0);
assert.match(ok.note, /תואם לדוח הסופי של טאביט \(214\.58/);
assert.match(ok.note, /7\.5 ש׳ הפסקות ירדו מה-100%/);
assert.match(ok.note, /שבת\/חג 29\.37/);

// the same person with 125% hours and the break partly off the 150% (the 100% could not absorb it)
const t2 = tabitFinal({ split: { day_100: 0.3, day_125: 2, day_150: 10, rest_100: 5 } });
assert.equal(t2.total, 17.3);
const ok2 = reconcileHours({ h100: 0, h125: 2, h150: 14.8, rest150: 5, total: 16.8, breaks: 0.5 }, t2);
assert.equal(ok2.ok, true, JSON.stringify(ok2.gaps));
assert.deepEqual([ok2.off100, ok2.off150], [0.3, 0.2]);

// a day counted twice in our figures (not Tabit's) → a named gap on the total and the 100%
const bad = reconcileHours({ h100: 140, h125: 0, h150: 78.27, rest150: 29.37, total: 218.27, breaks: 7.5 }, sara);
assert.equal(bad.ok, false);
assert.deepEqual(bad.gaps.map((g) => g.field), ["total", "h100", "breaks"]);
assert.equal(bad.gaps[0].diff, 11.19);
assert.match(bad.note, /^לא תואם לדוח הסופי של טאביט: total אצלנו 225\.77 \/ בטאביט 214\.58/);

// 125% hours never lose a break; rest150 must be the שבת + חג part
const bad125 = reconcileHours({ h100: 136.32, h125: 3, h150: 78.27, rest150: 20, total: 217.59, breaks: 0 }, { ...sara, h125: 4, total: 218.58 });
assert.deepEqual(bad125.gaps.map((g) => g.field), ["total", "h125", "rest150"]);

// two apps (kitchen + floor) of one person add up
const both = addTabitFinal(tabitFinal({ split: { day_100: 10, rest_100: 2 }, hours: 12, days: 2, shifts: 2 }), tabitFinal({ split: { day_100: 5.5, day_150: 1 }, hours: 6.5, days: 1, shifts: 1 }));
assert.deepEqual(both, { h100: 15.5, h125: 0, h150: 1, shabbat: 2, holiday: 0, rest: 2, total: 18.5, days: 3, shifts: 3 });

// a person missing on one side
assert.equal(reconcileHours(null, sara).note, "אין חישוב שכר לעובד");
assert.equal(reconcileHours({ h100: 1, h125: 0, h150: 0, rest150: 0, total: 1, breaks: 0 }, null).note, "העובד לא נמצא בדוח הסופי של טאביט");

// the month's summary
const sum = reconcileSummary([
  { name: "sara", tabitCheck: ok },
  { name: "twice", tabitCheck: bad },
  { name: "saved only", tabitCheck: null },
]);
assert.deepEqual({ checked: sum.checked, ok: sum.ok, notOk: sum.notOk.map((x) => x.name), missing: sum.missing }, { checked: 2, ok: 1, notOk: ["twice"], missing: ["saved only"] });

console.log("test_hours_reconcile: OK");
