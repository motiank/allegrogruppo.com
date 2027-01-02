// Test for the monthly hour caps of מוגבל שעות employees (shared/wage.js: hourCapExcess, capPayrollHours).
//
//   $ node scripts/test_wage_caps.js
//
// Owner 2027-01-02: "when calculating the limit for the 150% exclude Saturday and holidays — only real 150%":
// payroll_data[role].rest150 = the Saturday / holiday part of the 150% band; the limit counts hours[2] − rest150,
// and a cut never touches the Saturday / holiday hours. No DB.

import assert from "node:assert/strict";
import { hourCapExcess, capPayrollHours, cappedHours, restHours150, HOUR_CAPS } from "../shared/wage.js";

assert.deepEqual(HOUR_CAPS.map((c) => [c.idx, c.cap]), [[0, 182], [2, 45]]);

// 55 h at 150%, 35 of them Saturday / holiday → 20 h of real overtime: under the limit
const sam = { טבח: { hours: [100, 0, 55], tip: 0, completion: 0, rest150: 35 } };
assert.equal(cappedHours(sam["טבח"], 2), 20);
assert.equal(restHours150(sam), 35);
assert.deepEqual(hourCapExcess(sam), []);
assert.deepEqual(capPayrollHours(sam), sam, "nothing to cut");

// 56 h at 150%, 10 of them Saturday → 46 h of overtime: 1 h over the limit, cut from the overtime only
const omer = { טבח: { hours: [190, 0, 56], tip: 0, completion: 0, rest150: 10 } };
assert.deepEqual(hourCapExcess(omer), [
  { label: "100%", total: 190, cap: 182, excluded: 0 },
  { label: "150%", total: 46, cap: 45, excluded: 10 },
]);
assert.deepEqual(capPayrollHours(omer), { טבח: { hours: [182, 0, 55], tip: 0, completion: 0, rest150: 10 } });

// two roles: the excess comes off the role with the most OVERTIME first; the Saturday hours of each role stay
const two = {
  מלצר: { hours: [80, 0, 30], tip: 0, completion: 0, rest150: 25 }, // 5 h of overtime
  ברמן: { hours: [80, 0, 50], tip: 0, completion: 0, rest150: 5 }, // 45 h of overtime
};
assert.deepEqual(hourCapExcess(two), [{ label: "150%", total: 50, cap: 45, excluded: 30 }]);
assert.deepEqual(capPayrollHours(two), {
  מלצר: { hours: [80, 0, 30], tip: 0, completion: 0, rest150: 25 },
  ברמן: { hours: [80, 0, 45], tip: 0, completion: 0, rest150: 5 },
});

// a payroll saved before 2027-01-02 has no rest150: the whole 150% band counts, as before
const old = { טבח: { hours: [10, 0, 50], tip: 0, completion: 0 } };
assert.deepEqual(hourCapExcess(old), [{ label: "150%", total: 50, cap: 45, excluded: 0 }]);
assert.deepEqual(capPayrollHours(old), { טבח: { hours: [10, 0, 45], tip: 0, completion: 0 } });

// rest150 larger than the band (a break ate into it): never negative, never below the Saturday hours
const odd = { טבח: { hours: [0, 0, 3], tip: 0, completion: 0, rest150: 5 } };
assert.equal(cappedHours(odd["טבח"], 2), 0);
assert.equal(restHours150(odd), 3);

console.log("test_wage_caps: OK");
