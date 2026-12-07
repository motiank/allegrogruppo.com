// Tlush (תלוש) — the payroll-software-converted representation of an employee's
// pay, "the way it gets printed". It is the SOURCE OF TRUTH for the export file:
// once saved it is what the Micpal/Shiklulit xlsx is rendered from.
//
// Shape (per employee):
//   { payrollSoft, employeeNumber, ID_nmbr, name,
//     components: [ { recordType?, code, label, quantity, wage } ],
//     micRows? }           // the one wide Micpal row, present only for payrollSoft "mic"
//
// - Shiklulit: `components` ARE the long-format rows (one per component); the
//   export rebuilds the rows from them 1:1 (tlushToShikRows).
// - Micpal: `components` is a friendly breakdown for display; the export uses the
//   stored `micRows` verbatim (tlushToMicRows, flatMapped) so the file round-trips
//   exactly. ONE row per employee — Micpal pays one rate per employee (a second
//   row with the same number is priced at the first row's rate; owner 2026-12-07,
//   rows per rate rolled back); the other rates go in `otherRates`.

import {
  buildShikRowsForEmployee,
  SHIK_COMPONENTS,
} from "./ShikImportXL.js";

// Component labels keyed by `${recordType}:${componentCode}`.
const SHIK_COMPONENT_LABELS = {
  "1:1": "שכר יסוד שעתי",
  "1:31": "שכר שעתי בתעריף אחר",
  "1:33": "שכר מתלמד",
  "1:38": "שעות 125%",
  "1:39": "שעות 150%",
  "1:3": "נסיעות",
  "1:32": "בונוס",
  "2:21": "שווי ארוחות",
  "3:21": "מפרעה מטיפים",
  "4:4": "ימי עבודה משולמים",
  "4:7": "ימי עבודה בפועל",
  "4:5": "שעות עבודה בפועל",
};

const shikLabel = (recordType, code) =>
  SHIK_COMPONENT_LABELS[`${recordType}:${code}`] || `רכיב ${code}`;

const num = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// נטו/ברוטו classification per component: the wage-rate components (base
// salary/role-rate variants, overtime, shabbat, holiday) are נטו only when
// the row's resolved wage type is exactly hourly_net or global_net —
// hourly_min_net does NOT count as נטו here (it's still shown as ברוטו).
// Everything else (travel, bonus, meals, prepayment, attendance) is always
// ברוטו. Codes are shared between the Micpal and Shiklulit component sets
// (1 base/global, 31 other role rate, 33 trainee, 38/39 overtime,
// "shabbat"/"holiday").
const WAGE_RATE_COMPONENT_CODES = new Set([1, 31, 33, 38, 39, "shabbat", "holiday"]);
const NET_WAGE_KINDS = new Set(["hourly_net", "global_net"]);
const componentNetGross = (code, isNet) =>
  WAGE_RATE_COMPONENT_CODES.has(code) ? (isNet ? "net" : "gross") : "gross";

// The subset of buildExportRow fields the Micpal exporter consumes (kept on the
// tlush so the export can be regenerated verbatim).
const MIC_ROW_FIELDS = [
  "keyName",
  "ID_nmbr",
  "vacation",
  "hourlyWage",
  "workdays",
  "hours100",
  "wage125",
  "hours125",
  "wage150",
  "hours150",
  "hoursSum",
  "shabbat",
  "holiday",
  "amount",
  "net",
  "travel",
  "completion",
  "bonus",
  "standardDays",
  "standardHours",
  "inAdvance",
  "meals",
  "mealWorth",
];

const pickMicRow = (row) => {
  const out = {};
  for (const k of MIC_ROW_FIELDS) out[k] = row[k];
  return out;
};

// Micpal pays ONE hourly rate per employee. From 2026-10-24 to 2026-12-07 the
// file carried a row per real rate (same מס עובד) — but Micpal does not pay a
// second row at its own rate: it summed the hours and priced every hour at the
// first row's rate (owner 2026-12-07: 10h at ₪40 + 20h at ₪50 came out as 30h
// at ₪40 — "roll it back"). So the file is one row per employee again, every
// hour at the employee's default rate (row.hourlyWage), the employee's own נטו
// flag. A role paid at another real rate is reported in `otherRates` (with the
// difference the file does not pay) so the office pays it by hand — the תלוש
// shows exactly what the file pays, never a split the file cannot make.

// Group {rate, h100, h125, h150} entries by real rate, summed and sorted by
// total hours descending (most hours first).
function groupByRate(entries) {
  const byRate = new Map();
  for (const r of entries) {
    const key = r.rate == null ? "null" : String(r.rate);
    if (!byRate.has(key)) {
      byRate.set(key, { rate: r.rate, h100: 0, h125: 0, h150: 0 });
    }
    const g = byRate.get(key);
    g.h100 += Number(r.h100) || 0;
    g.h125 += Number(r.h125) || 0;
    g.h150 += Number(r.h150) || 0;
  }
  return [...byRate.values()].sort(
    (a, b) => b.h100 + b.h125 + b.h150 - (a.h100 + a.h125 + a.h150),
  );
}

// The roles of this employee whose real rate differs from the rate the Micpal
// file pays (row.hourlyWage): [{ rate, h100, h125, h150, hours, diff }], most
// hours first. `diff` = what those hours earn at their real rate minus what the
// file pays for them (negative when the file pays more). Empty for a global
// employee or when every role is at the default rate.
export function otherRateGroups(row) {
  if (row.isGlobal) return [];
  const base = num(row.hourlyWage);
  const breakdown = Array.isArray(row.roleBreakdown) ? row.roleBreakdown : [];
  return groupByRate(
    breakdown.filter((r) => num(r.rate) != null && num(r.rate) !== base),
  ).map((g) => {
    const weighted = g.h100 + g.h125 * 1.25 + g.h150 * 1.5;
    return {
      rate: g.rate,
      h100: g.h100,
      h125: g.h125,
      h150: g.h150,
      hours: g.h100 + g.h125 + g.h150,
      diff: Math.round(weighted * (g.rate - (base ?? 0)) * 100) / 100,
    };
  });
}

// Micpal display breakdown — each meaningful column of the ONE Micpal row
// becomes a {code,label,quantity,wage} line, so the תלוש shows what the file
// pays. Mirrors the exporter's "blank cells are skipped" rule.
const decomposeMicComponents = (row) => {
  const comps = [];
  const isNet = NET_WAGE_KINDS.has(row.netKind);
  // Hour-based line: quantity = hours, wage = rate. Skipped when no hours.
  const addHours = (code, label, hours, rate) => {
    const q = num(hours);
    if (q == null || q === 0) return;
    comps.push({
      code,
      label,
      quantity: q,
      wage: num(rate) ?? 0,
      netGross: componentNetGross(code, isNet),
    });
  };
  // Amount line: quantity = count, wage = amount. Skipped when no amount.
  const addAmount = (code, label, quantity, amount) => {
    const w = num(amount);
    if (w == null || w === 0) return;
    comps.push({
      code,
      label,
      quantity: num(quantity) ?? 1,
      wage: w,
      netGross: componentNetGross(code, isNet),
    });
  };
  if (row.isGlobal) {
    addAmount(1, "שכר גלובאלי", 1, row.amount);
  } else {
    addHours(1, "שכר יסוד שעתי", row.hours100, row.hourlyWage);
    addHours(38, "שעות 125%", row.hours125, row.wage125);
    addHours(39, "שעות 150%", row.hours150, row.wage150);
    addHours("shabbat", "שבת", row.shabbat, row.hourlyWage);
    addHours("holiday", "חג", row.holiday, row.hourlyWage);
  }
  addAmount(3, "נסיעות", 1, row.travel);
  addAmount(32, "בונוס", 1, row.bonus);
  if (num(row.meals)) addAmount(21, "ארוחות", row.meals, row.mealWorth);
  return comps;
};

// Build the tlush for one employee. `row` is a buildExportRow() result.
export function buildTlush(row, payrollSoft, { workMonth } = {}) {
  const employeeNumber = row.keyName ? Number(row.keyName) : null;
  const base = {
    payrollSoft,
    employeeNumber,
    ID_nmbr: row.ID_nmbr || "",
    name: row.name || "",
    // Gross pay from hourly-min (tip-based) roles at their real effective
    // rate (national minimum + bonus top-up) — shown in the תלוש view next
    // to the employee's total gross.
    hourlyMinGross: Number(row.hourlyMinGross) || 0,
  };

  if (payrollSoft === "shik") {
    const rows = buildShikRowsForEmployee(workMonth, {
      ...row,
      employeeNumber,
    });
    const isNet = NET_WAGE_KINDS.has(row.netKind);
    const components = rows.map((r) => ({
      recordType: r.recordType,
      code: r.componentCode,
      label: shikLabel(r.recordType, r.componentCode),
      quantity: r.quantity,
      wage: r.rate,
      netGross: componentNetGross(r.componentCode, isNet),
    }));
    return { ...base, components };
  }

  // Micpal
  const otherRates = otherRateGroups(row);
  return {
    ...base,
    components: decomposeMicComponents(row),
    // The employee worked at more than one real rate; the file (and this
    // תלוש) pays every hour at the default rate — see otherRates.
    mixedRates: otherRates.length > 0,
    // The roles at another rate, with the difference the file does not pay
    // (to pay by hand) — see otherRateGroups.
    otherRates,
    // The one Micpal row (kept verbatim so the file round-trips exactly).
    micRows: [pickMicRow(row)],
  };
}

// tlush → Shiklulit rows (consumed by ShikImportXL.generate-style writers).
export function tlushToShikRows(tlush, workMonth) {
  return (tlush.components || []).map((c) => ({
    workMonth,
    employeeNumber: tlush.employeeNumber,
    recordType: c.recordType,
    componentCode: c.code,
    rate: c.wage,
    quantity: c.quantity,
  }));
}

// tlush → Micpal wide row(s) (consumed by MicpImportXL.generate). One row per
// employee since 2026-12-07 (a saved tlush of 2026-10-24 … 2026-12-07 may still
// hold several) — callers flatMap.
export function tlushToMicRows(tlush) {
  return tlush.micRows || [];
}

export { SHIK_COMPONENT_LABELS, SHIK_COMPONENTS };
