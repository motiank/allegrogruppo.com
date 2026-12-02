// Manpower changes of a month (owner 2026-12-03: "when asking for manpower changes — the ones who left and the new ones in
// the last month — give only the name and the Micpal number; on every employee list the payroll number must be there
// when it exists, always"). Pure: the months, the diff of who worked, and the employee number of a person from the two
// places it can come from. The data (clock times, employees, the payroll software's own list) is read in
// src/services/ai.js `staffChanges`. Tests: test/test_staff_changes.mjs.

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The last day of "YYYY-MM". */
export function monthEnd(month) {
  const m = MONTH.exec(month);
  if (!m) throw new Error('month must be YYYY-MM');
  return `${month}-${String(new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()).padStart(2, '0')}`;
}

/** The month before "YYYY-MM". */
export function monthBefore(month) {
  const m = MONTH.exec(month);
  if (!m) throw new Error('month must be YYYY-MM');
  const y = Number(m[1]), mo = Number(m[2]);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}

/** The last FULL month before `today` (YYYY-MM-DD) — "the last month" of the owner's question. */
export function lastFullMonth(today) {
  return monthBefore(String(today).slice(0, 7));
}

/**
 * The two windows of a staff-changes question: the month and the month before it, each as from / to.
 * @param {string} month "YYYY-MM"
 */
export function changeWindows(month) {
  if (!MONTH.test(String(month || ''))) throw new Error('month must be YYYY-MM');
  const prev = monthBefore(month);
  return { month, from: `${month}-01`, to: monthEnd(month), prevMonth: prev, prevFrom: `${prev}-01`, prevTo: monthEnd(prev) };
}

/** The key of a person who clocked: the employee id when Allegro linked the clock row, else the clock name. */
export const personKey = (employeeId, name) => (employeeId != null ? `e:${employeeId}` : `n:${String(name || '').trim()}`);

/**
 * Who left and who is new between two months of clock times.
 * @param {Map<string, {employeeId: string|null, name: string, hours: number, days: number}>} prev the people who worked in the month before
 * @param {Map<string, {employeeId: string|null, name: string, hours: number, days: number}>} cur the people who worked in the month
 * @returns {{ left: object[], joined: object[], stayed: number }} left = in prev and not in cur; joined = in cur and not in prev
 */
export function diffWorkers(prev, cur) {
  const left = [], joined = [];
  for (const [k, p] of prev) if (!cur.has(k)) left.push({ ...p, hoursBefore: round2(p.hours), daysBefore: p.days });
  for (const [k, c] of cur) if (!prev.has(k)) joined.push({ ...c, hoursIn: round2(c.hours), daysIn: c.days });
  const stayed = [...cur.keys()].filter((k) => prev.has(k)).length;
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'he');
  return { left: left.sort(byName), joined: joined.sort(byName), stayed };
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * The payroll-software number of an employee: the admin's own link by ID number (`payrollNumber` on the employee row), else
 * the cross list's link (`cross`: employeeId → { employeeNumber, linkedBy }) — by ID too, or by the name only (a guess).
 * @returns {{ employeeNumber: string|null, numberBy: 'id'|'name'|null }}
 */
export function numberOf(employee, cross) {
  const own = employee?.payrollNumber != null && String(employee.payrollNumber).trim() !== '' ? String(employee.payrollNumber).trim() : null;
  if (own) return { employeeNumber: own, numberBy: 'id' };
  const x = cross?.get(String(employee?.id ?? employee?.employeeId ?? ''));
  if (x?.employeeNumber) return { employeeNumber: String(x.employeeNumber), numberBy: x.linkedBy === 'name' ? 'name' : 'id' };
  return { employeeNumber: null, numberBy: null };
}

/** The cross list's rows → Map employeeId → { employeeNumber, linkedBy } (an id link beats a name link). */
export function crossMap(rows) {
  const m = new Map();
  for (const r of rows || []) {
    const id = r?.employee?.employeeId;
    if (id == null || !r.employeeNumber) continue;
    const prev = m.get(String(id));
    if (!prev || (prev.linkedBy !== 'id' && r.linkedBy === 'id')) m.set(String(id), { employeeNumber: String(r.employeeNumber), linkedBy: r.linkedBy || null });
  }
  return m;
}
