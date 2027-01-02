// The rule when testing hours (owner 2027-01-02: "the calculation of the hours does not settle with the final report from
// the Shift — check the API of the final reports and compare it with the report in the chat; add this as a rule when testing
// hours"): every hours figure the payroll gives must SETTLE with Tabit Shift's own final report of the month — the
// "General summary" row of the detailed report (`/api/report/?report=detailed`, stored in `tabit_shift_reports`): 100% / 125% /
// 150% / שבת (rest_100) / חג (holiday_100) / total, BEFORE breaks. Exactly two rules separate our figures from Tabit's:
//   1. the break rule (payroll_calc_rules.md 2.5): 0.5 h off every day over 7 paid hours, taken from 100% first, then 150%;
//   2. the Saturday / holiday rule (2.2): rest_100 + holiday_100 are added to the 150% band (`rest150` keeps that part).
// So: ours.total + breaks = Tabit's total; ours.h125 = Tabit's 125%; ours.rest150 = Tabit's שבת + חג (unless a break ate
// into it); ours.h150 − rest150 = Tabit's 150% (same caveat); the hours taken off 100% and 150% add up to the breaks.
// Anything else is a gap the answer must name. Used by the admin's /payroll/build (`tabitCheck` per employee), the tests
// and `scripts/check_hours_vs_tabit.js`. Pure: no DB, no network.

export const HOURS_TOLERANCE = 0.02; // two rounded figures may differ by a cent of an hour

const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
export const round2 = (x) => Math.round(num(x) * 100) / 100;

/** Tabit's final-report figures of one person from the General summary's split ({ day_100, day_125, day_150, rest_100,
 *  holiday_100 }) and its total: { h100, h125, h150, shabbat, holiday, rest (= שבת + חג), total, days, shifts }. */
export const tabitFinal = ({ split = {}, hours = null, days = null, shifts = null } = {}) => {
  const h100 = round2(split.day_100);
  const h125 = round2(split.day_125);
  const h150 = round2(split.day_150);
  const shabbat = round2(split.rest_100);
  const holiday = round2(split.holiday_100);
  const fromSplit = round2(h100 + h125 + h150 + shabbat + holiday);
  return { h100, h125, h150, shabbat, holiday, rest: round2(shabbat + holiday), total: hours == null ? fromSplit : round2(hours), days: days ?? null, shifts: shifts ?? null };
};

/** Add the final-report figures of one person in several Tabit apps (Raanana: kitchen + floor) — the extraction merges
 *  such a person by name too. */
export const addTabitFinal = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const out = {};
  for (const k of ["h100", "h125", "h150", "shabbat", "holiday", "rest", "total"]) out[k] = round2(num(a[k]) + num(b[k]));
  out.days = a.days == null && b.days == null ? null : num(a.days) + num(b.days);
  out.shifts = a.shifts == null && b.shifts == null ? null : num(a.shifts) + num(b.shifts);
  return out;
};

/**
 * Does the payroll's hours by rate of one person settle with Tabit's final report?
 * byRate = { h100, h125, h150, rest150, total, breaks } (the admin's hoursByRate), tabit = tabitFinal(...).
 * → { ok, gaps: [{ field, ours, tabit, diff }], breaks, off100, off150, note } — off100 / off150 = the hours the break rule
 *   took off each band (what explains 100% and 150% being below Tabit's), note = the Hebrew line the chat can print.
 */
export const reconcileHours = (byRate, tabit, tolerance = HOURS_TOLERANCE) => {
  if (!byRate || !tabit) return { ok: false, gaps: [{ field: !byRate ? "ours" : "tabit", ours: null, tabit: null, diff: null }], breaks: 0, off100: 0, off150: 0, note: !byRate ? "אין חישוב שכר לעובד" : "העובד לא נמצא בדוח הסופי של טאביט" };
  const breaks = round2(byRate.breaks);
  const gaps = [];
  const gap = (field, ours, tab, bad) => {
    const diff = round2(num(ours) - num(tab));
    if (bad) gaps.push({ field, ours: round2(ours), tabit: round2(tab), diff });
    return diff;
  };
  const within = (d, lo, hi) => d >= lo - tolerance && d <= hi + tolerance;
  // the whole month: ours after breaks + the breaks = Tabit's total
  gap("total", round2(num(byRate.total) + breaks), tabit.total, !within(num(byRate.total) + breaks - tabit.total, 0, 0));
  // 125%: the break rule never touches it
  gap("h125", byRate.h125, tabit.h125, !within(num(byRate.h125) - tabit.h125, 0, 0));
  // 100%: Tabit's figure minus what the break rule took (0 … breaks)
  const off100 = round2(tabit.h100 - num(byRate.h100));
  gap("h100", byRate.h100, tabit.h100, !within(off100, 0, breaks));
  // 150% (with שבת + חג inside): Tabit's 150% + שבת + חג minus the rest of the break
  const off150 = round2(tabit.h150 + tabit.rest - num(byRate.h150));
  gap("h150", byRate.h150, round2(tabit.h150 + tabit.rest), !within(off150, 0, breaks));
  // the two deductions are the breaks
  if (!within(off100 + off150 - breaks, 0, 0)) gaps.push({ field: "breaks", ours: breaks, tabit: round2(off100 + off150), diff: round2(breaks - off100 - off150) });
  // the שבת / חג part of the 150% band
  const restExpected = Math.min(tabit.rest, num(byRate.h150));
  gap("rest150", byRate.rest150, restExpected, !within(num(byRate.rest150) - restExpected, 0, 0));
  const ok = gaps.length === 0;
  const parts = [];
  if (off100 > tolerance) parts.push(`${off100} ש׳ הפסקות ירדו מה-100%`);
  if (off150 > tolerance) parts.push(`${off150} ש׳ הפסקות ירדו מה-150%`);
  if (tabit.rest > tolerance) parts.push(`שבת/חג ${tabit.rest} בתוך ה-150%`);
  const note = ok
    ? `תואם לדוח הסופי של טאביט (${tabit.total} ש׳)${parts.length ? ": " + parts.join(", ") : ""}`
    : `לא תואם לדוח הסופי של טאביט: ${gaps.map((g) => `${g.field} אצלנו ${g.ours} / בטאביט ${g.tabit}`).join("; ")}`;
  return { ok, gaps, breaks, off100, off150, note };
};

/** The month's verdict over every employee's tabitCheck: { checked, ok, notOk: [{ name, gaps }], missing: [names without a
 *  Tabit row] }. `rows` = [{ name, tabitCheck }]. */
export const reconcileSummary = (rows) => {
  const out = { checked: 0, ok: 0, notOk: [], missing: [] };
  for (const r of rows || []) {
    const c = r && r.tabitCheck;
    if (!c) {
      out.missing.push(r?.name);
      continue;
    }
    out.checked += 1;
    if (c.ok) out.ok += 1;
    else out.notOk.push({ name: r.name, gaps: c.gaps, note: c.note });
  }
  return out;
};
