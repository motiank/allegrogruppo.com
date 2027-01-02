// Questions and requests in words (Hebrew or English).
//
// The model never computes a number. The flow:
//   1. the user asks → joya_ai_requests row, THINKING
//   2. the AI runner (hq/runner, `claude -p`, no API key) reads the context and
//      picks calculations from CALCS below (and, for a change request, the changes)
//   3. the hub runs the calculations WITH THE ASKING USER'S ACCESS and validates the
//      changes with the same checks the UI uses → stored in calcs_json / proposal_json
//   4. the runner writes the answer from those results only; numbers in the answer that
//      are not in the results are listed in meta.unverifiedNumbers and shown as a warning
//   5. a proposed change is shown as a diff and saved only when the user taps Apply
import { q, one, err, audit, parseJson, todayLocal, getConfig, updateConfig } from '../db.js';
import { assertLocation, canLocation, loadAccess } from '../access.js';
import * as analytics from './analytics.js';
import * as quality from './quality.js';
import * as payroll from './payroll.js';
import * as repl from './replenishment.js';
import * as staffing from './staffing.js';
import * as work from './work.js';
import * as shiftModel from './shiftModel.js';
import * as bank from './bank.js';
import * as fin from './finance.js';
import * as vatIncome from './vatIncome.js';
import * as vatInput from './vatInput.js';
import * as vatStatement from './vatStatement.js';
import * as legal from './legal.js';
import { createSheet, sheetsUnavailable, upsertDriveFile } from './sheets.js';
import { upsertDriveDoc, readDriveDocText, exportDriveDoc } from './docs.js';
import * as payments from './payments.js';
import * as fixedSheets from './fixedSheets.js';
import * as source from './source.js';
import { attendanceReport, clockRows, inDepartment } from './attendance.js';
import { recentSameWeekday } from './demand.js';
import { addDays } from '../lib/recommend.js';
import { listRoles, listShifts, listLocations } from './master.js';
import { pageChoice } from '../../lib/pageChoice.js';
import { isTeamQuestion, teamMapAnswer } from '../../lib/teamMap.js';
import { isRequestMapQuestion, requestMapAnswer } from '../../lib/requestMap.js';
import { groupOf } from '../../lib/calcGroups.js';
import { matchJobCommand, JOBS } from '../../../shared/jobCommands.js';
import * as jobs from './jobs.js';
import log from '../../lib/log.js';
import { changeWindows, lastFullMonth, personKey, diffWorkers, numberOf, crossMap } from '../../lib/staffChanges.js';

const THINKING_TIMEOUT_MS = Number(process.env.JOYA_AI_TIMEOUT_MS ?? 6 * 60_000);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Most calculations one request may run. Sent to the model in the context (limits.maxCalcs).
export const MAX_CALCS = 6;
// The chat's memory: the earlier questions of the same user in the same chat, so a short follow-up ("and last year?",
// "only Raanana") keeps its period, restaurants and topic. Only recent answered ones; their answers are cut.
// The chat history the runner gets (owner 2026-12-26: the Writer must know the chat, so a repeated or sharpened question gets the
// complete answer instead of the same partial one): the last 8 answered questions of the last 12 hours, the answers cut at 4,000
// characters (a table of ~40 rows survives). The planners still read only the last 3 (runner historyBlock last: 3); the Writer all of them.
export const HISTORY_MAX = 8;
export const HISTORY_HOURS = 12;
export const HISTORY_ANSWER_CHARS = 4000;
// A chat keeps its newest CHAT_KEEP questions (owner, 2026-11-04: "keep up to 100"); the client loads CHAT_PAGE at a time.
export const CHAT_KEEP = 100;

function locs(access, p) {
  const ids = p.locationIds ?? (p.locationId != null ? [p.locationId] : null);
  // no location given → the picker choice the question was asked with (access.scopeIds, see compute), else all
  if (!ids) return access.scopeIds ?? access.locationIds;
  const asked = (Array.isArray(ids) ? ids : [ids]).map(String);
  const allowed = asked.filter((id) => canLocation(access, id));
  if (!allowed.length) throw err('FORBIDDEN', 'no access to the requested location(s)');
  return allowed;
}
// The payroll files per location (owner 2026-12-05: "if the user requests the file — the full process: Tabit update, build the
// payroll (keeping but ignoring the problems), export the file — to the Drive only, and provide the link"). ALWAYS the full
// process, never a saved month: the admin reads the month from Tabit Shift again (chain admin; others build from the stored
// reports), extracts the shifts, keeps the saved advances, builds every employee's payslip lines (Local API POST /payroll/build),
// the two files are fetched from it (GET /payroll/build.xlsx: the payslip Excel in the Shifts page's format, the Micpal / Shiklulit
// import file) and put in the owner's Drive folder as Excel files — one file per branch, month and kind, replaced in place on the
// next request (sheets.js upsertDriveFile) — and the answer carries the links (the chat shows them under the answer) and the
// shift issues (a clock entry or exit missing), the exceptions, the hour-cap warnings, the employees that cannot be exported and
// the new ones. The problems never stop the build. Nothing is kept in Joya.
async function payrollFiles(access, p) {
  if (!access.payroll) throw err('FORBIDDEN', 'payroll files need payroll access');
  if (p.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(p.month))) throw err('BAD_REQUEST', 'month must be YYYY-MM');
  const names = new Map((await listLocations(access)).map((l) => [String(l.id), l.name]));
  // the payroll month: the one asked, else the month before today's (a payroll is made after its month ends)
  const t = todayLocal();
  const prev = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  const month = p.month ? String(p.month) : prev;
  const headers = { 'X-Joya-User': access.username, ...(access.isAdmin ? { 'X-Joya-Admin': '1' } : {}) };
  const files = [];
  for (const id of locs(access, p)) {
    const location = names.get(String(id)) ?? id;
    try {
      const b = await source.payrollBuild(id, month, { refresh: !!access.isAdmin, headers });
      const issues = b.issues || {};
      const drive = {};
      const driveErrors = {};
      for (const kind of ['tlush', 'import']) {
        try {
          const f = await source.payrollBuildFile(id, month, kind);
          const up = await upsertDriveFile({ key: `payroll:${id}:${month}:${kind}`, name: f.fileName, buffer: f.buffer });
          drive[kind] = { url: up.url, name: up.name, replaced: !up.created };
        } catch (e) {
          driveErrors[kind] = e.message;
        }
      }
      await audit(access.username, 'PAYROLL_FILE_BUILT', 'payroll_file', null, String(id), { month, drive: Object.keys(drive), errors: driveErrors });
      files.push({
        locationId: id,
        location,
        month,
        built: true,
        refreshedFromTabit: !!b.refreshed,
        tabitReportLoadedAt: b.fetchedAt ?? null,
        payrollSoft: b.payrollSoft,
        totals: b.totals,
        // owner 2027-01-02 ("the hours by rate"): every employee's hours at 100 / 125 / 150% after the break rule, paid or not
        employees: (b.employees || []).map((e) => ({ name: e.name, employeeNumber: e.employeeNumber, exportable: e.exportable, reasons: e.reasons, gross: e.gross, net: e.net, hours: e.hours ?? null, hoursByRate: e.hoursByRate ?? null, tabit: e.tabit ?? null, tabitCheck: e.tabitCheck ?? null, byRole: e.byRole ?? [] })),
        // the rule when testing hours (owner 2027-01-02): every figure is checked against Tabit's final report
        tabitCheck: issues.tabitCheck || null,
        hoursNote:
          'hoursByRate = the hours of the payroll calculation (Tabit\'s own 100 / 125 / 150% buckets, after the break rule), for every employee, paid or not; rest150 = the Saturday / holiday part of h150. tabit = the same person in Tabit\'s FINAL report (the General summary: h100 / h125 / h150 / shabbat / holiday / total, BEFORE breaks — what the owner sees in Tabit Shift); tabitCheck = whether hoursByRate settles with it (ok, gaps, off100 / off150 = the break hours taken off each band, note in Hebrew): only the break rule (0.5 h per day over 7 h, off 100% first) and שבת/חג sitting inside our 150% may separate the two — any other gap must be named. hourCapWarnings are a CHECK only — no hour was changed: from = the hours that count (150%: the real overtime, without Saturday / holiday = excluded), to = the limit; only a מוגבל שעות employee is cut in the export',
        shiftIssues: (issues.shifts || []).map((i) => ({ employee: i.employee, date: i.date, role: i.role, entry: i.entry || null, exit: i.exit || null, missing: i.missing })),
        exceptions: issues.exceptions || [],
        hourCapWarnings: issues.hourCaps || [],
        notExportable: issues.unexportable || [],
        newEmployees: issues.newEmployees || [],
        savedEmployeesNotInTabit: issues.notInTabit || [],
        drive: Object.keys(drive).length ? drive : null,
        ...(Object.keys(driveErrors).length ? { driveErrors } : {}),
        note: 'built now from Tabit Shift, as the Shifts page does, NOT saved in the admin; the files are in the Drive folder (the chat shows the links); advances or values typed by hand on the page are not in this build',
      });
    } catch (e) {
      files.push({ locationId: id, location, month, built: false, error: e.message, drive: null });
    }
  }
  return { source: 'Allegro admin, the payroll built from Tabit Shift (Local API /payroll/build, /payroll/build.xlsx); the files in the Drive folder', period: { month }, files };
}

/** One payroll file for the download route: { buffer, fileName }. built = the month built from the Tabit reports (not the saved one). */
export async function payrollFile(access, locationId, month, kind, { built = false } = {}) {
  if (!access.payroll) throw err('FORBIDDEN', 'payroll files need payroll access');
  if (!['tlush', 'import'].includes(kind)) throw err('NOT_FOUND', 'unknown file');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw err('BAD_REQUEST', 'month must be YYYY-MM');
  assertLocation(access, String(locationId));
  const f = built ? await source.payrollBuildFile(locationId, month, kind) : await source.payrollFile(locationId, month, kind);
  await audit(access.username, 'PAYROLL_FILE_DOWNLOADED', 'payroll_file', null, String(locationId), { month, kind, built });
  return f;
}

// Employees with their wages (Allegro /employees), for users with payroll access. No national ids or phones.
// The payroll-software employee number (מס' עובד במיכפל / בשקלולית) of a person, or the person of a number (owner
// 2026-12-02: "an API to cross an employee name with its Micpal number, so that the HQ can use it"): Allegro's
// /employees/payroll-numbers, within the user's locations. The answer carries no ID numbers.
async function employeeNumber(access, p) {
  if (!access.payroll) throw err('FORBIDDEN', 'employee numbers need payroll access');
  const ids = locs(access, p);
  const names = new Map((await listLocations(access)).map((l) => [String(l.id), l.name]));
  const q = p.q == null ? '' : String(p.q).trim();
  const all = !q && (p.all === true || p.all === 'true');
  if (!q && !all) throw err('BAD_REQUEST', 'q (a name or a number) is required, or all: true for the whole list');
  const { data, meta } = await source.payrollNumbers({ q, company: p.company, locationIds: ids, linked: p.linked, limit: p.limit || (all ? 500 : 50) });
  const rows = data.map((r) => ({
    employeeNumber: r.employeeNumber,
    name: r.name || r.employee?.name || null,
    payrollName: r.name,
    company: r.company?.label || r.company?.code || null,
    software: r.company?.software || null,
    employee: r.employee ? { ...r.employee, location: names.get(String(r.employee.branch)) || r.employee.branch } : null,
    linkedBy: r.linkedBy,
    ...(r.fit ? { fit: { 3: 'exact', 2: 'words', 1: 'skeleton' }[r.fit] || r.fit } : {}),
    ...(r.sameNameCount ? { sameNameCount: r.sameNameCount } : {}),
  }));
  const found = rows.filter((r) => r.employeeNumber);
  return {
    source: 'allegro_payroll_numbers',
    q: q || null,
    fit: meta.fit || null,
    count: rows.length,
    total: meta.total ?? rows.length,
    rows,
    // the short verdict for one person: the number, or why there is none
    verdict: !q ? null : !rows.length ? 'not_found' : found.length === 1 && rows.length === 1 ? 'one' : found.length ? 'several' : 'no_number_yet',
    counts: meta.counts || null,
    companies: meta.companies || null,
    indexLoadedAt: meta.indexLoadedAt || null,
    note: 'employeeNumber = the number in the payroll software (מיכפל for פסטה לינה, שקלולית for פרימיום איטליה) from its own employee list as last loaded on the Shifts page (indexLoadedAt); linkedBy "id" = the same ID number in the admin (sure), "name" = the same name only (a guess), null = no admin employee with that number or no number yet (no form 101)',
  };
}

// The payroll-software numbers of the employees of these locations (owner 2026-12-03: "on every request for an employee
// list we must receive the Micpal number if it exists — always"): the admin's cross list (/employees/payroll-numbers, linked
// rows only — by the ID number, else by the name = a guess) → Map employeeId → { employeeNumber, linkedBy }. The employee
// row's own number (linked by the admin by ID) wins; this adds the name links. An error here never fails the question.
async function payrollNumbersOf(ids) {
  try {
    const { data } = await source.payrollNumbers({ locationIds: ids, linked: '1', limit: 10000 });
    return crossMap(data);
  } catch (e) {
    log.warn({ err: e?.message }, 'payroll numbers cross list unavailable');
    return new Map();
  }
}

// The payroll software of a location: מיכפל (פסטה לינה) or שקלולית (פרימיום איטליה), by the company of the branch.
async function payrollSoftwareOf(access) {
  const out = new Map();
  for (const l of await listLocations(access)) out.set(String(l.id), l.company?.key === 'eatalia' ? 'שקלולית' : 'מיכפל');
  return out;
}

// The people who clocked in a window (Tabit via Allegro /shifts/raw): Map personKey → { employeeId, name, hours, days,
// linked } — linked false = a clock name Allegro could not link to an employee. Rows without a clock-out are counted apart.
async function peopleWhoWorked(ids, from, to) {
  const people = new Map();
  let missingClockOut = 0;
  for (const loc of ids) {
    for (const r of await source.rawShifts(loc, from, to)) {
      if (!r.clockIn || !r.clockOut) {
        missingClockOut++;
        continue;
      }
      const h = (Date.parse(r.clockOut.replace(' ', 'T')) - Date.parse(r.clockIn.replace(' ', 'T'))) / 3.6e6;
      if (!(h > 0)) continue;
      const k = personKey(r.employeeId, r.employeeName);
      const w = people.get(k) || { employeeId: r.employeeId != null ? String(r.employeeId) : null, name: r.employeeName, locationId: String(loc), hours: 0, days: new Set(), linked: r.employeeId != null };
      w.hours += h;
      w.days.add(r.date);
      people.set(k, w);
    }
  }
  for (const w of people.values()) w.days = w.days.size;
  return { people, missingClockOut };
}

// Manpower changes of a month (owner 2026-12-03): who worked in the month before and not in the month (left), who worked
// in the month and not in the month before (new) — by the Tabit clock times, the same people as the employees calc —
// each with the NAME and the EMPLOYEE NUMBER in the payroll software, which is what the owner wants to see.
async function staffChanges(access, p) {
  if (!access.payroll) throw err('FORBIDDEN', 'manpower changes need payroll access');
  const ids = locs(access, p);
  const names = new Map((await listLocations(access)).map((l) => [String(l.id), l.name]));
  const software = await payrollSoftwareOf(access);
  const month = p.month ? String(p.month) : lastFullMonth(todayLocal());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw err('BAD_REQUEST', 'month must be YYYY-MM');
  const w = changeWindows(month);
  const [prev, cur] = await Promise.all([peopleWhoWorked(ids, w.prevFrom, w.prevTo), peopleWhoWorked(ids, w.from, w.to)]);
  const { left, joined, stayed } = diffWorkers(prev.people, cur.people);
  const employees = new Map((await source.employees(ids)).map((e) => [String(e.id), e]));
  const cross = await payrollNumbersOf(ids);
  const row = (x) => {
    const e = x.employeeId ? employees.get(x.employeeId) : null;
    const n = e ? numberOf(e, cross) : { employeeNumber: null, numberBy: null };
    return {
      name: e?.name || x.name,
      employeeNumber: n.employeeNumber,
      numberBy: n.numberBy,
      payrollSoftware: software.get(x.locationId) || 'מיכפל',
      location: names.get(x.locationId) ?? x.locationId,
      inEmployees: !!e,
      active: e ? e.active : null,
      contractor: e ? e.contractor : null,
      ...(x.hoursBefore != null ? { hoursBefore: x.hoursBefore, daysBefore: x.daysBefore } : { hoursIn: x.hoursIn, daysIn: x.daysIn }),
    };
  };
  const leftRows = left.map(row), newRows = joined.map(row);
  const noNumber = (rows) => rows.filter((r) => !r.employeeNumber).length;
  return {
    source: 'Tabit clock times via Allegro (/shifts/raw) for both months; names and numbers from Allegro /employees + /employees/payroll-numbers (the payroll software\'s own list)',
    period: { from: w.from, to: w.to },
    month: w.month,
    monthBefore: w.prevMonth,
    rule: `left = clocked in ${w.prevMonth} and not in ${w.month}; new = clocked in ${w.month} and not in ${w.prevMonth}`,
    counts: { workedBefore: prev.people.size, worked: cur.people.size, stayed, left: leftRows.length, new: newRows.length, leftWithoutNumber: noNumber(leftRows), newWithoutNumber: noNumber(newRows) },
    left: leftRows,
    new: newRows,
    missingClockOut: { monthBefore: prev.missingClockOut, month: cur.missingClockOut },
    note: 'employeeNumber = the number in the payroll software (payrollSoftware: מיכפל / שקלולית); numberBy "id" = linked by the ID number (sure), "name" = by the name only (a guess, say so); null = no number (no form 101 yet, or inEmployees false = a clock name with no employee record). A person is "left" by the clock times only — not by the admin\'s active flag. Contractors (קבלן) are listed like everyone',
  };
}

async function employeeList(access, p) {
  if (!access.payroll) throw err('FORBIDDEN', 'wages need payroll access');
  const ids = locs(access, p);
  const names = new Map((await listLocations(access)).map((l) => [String(l.id), l.name]));
  const want = p.active === 'all' ? null : p.active === false || p.active === 'false' ? false : true;
  const text = p.q ? String(p.q).trim().toLowerCase() : null;
  const role = p.role ? String(p.role).trim() : null;
  // department (owner 2027-01-02): 'kitchen' | 'floor' = the Tabit clock app the person punched on (Raanana has one per
  // department) — NOT the role word; needs a period (it comes from the clock rows)
  const department = p.department ? String(p.department).trim().toLowerCase() : null;
  if (department && !['kitchen', 'floor'].includes(department)) throw err('BAD_REQUEST', 'department must be "kitchen" or "floor"');
  // with a period: the clock times (Tabit via Allegro /shifts/raw, linked to the employee by Allegro) per person
  const period = p.from && p.to ? range(p) : null;
  if (department && !period) throw err('BAD_REQUEST', 'department needs from / to (it comes from the clock rows of the period)');
  const worked = new Map();
  const unlinked = new Map();
  const tabit = new Map(); // Tabit's own month totals per clock name
  let missingClockOut = 0;
  if (period) {
    for (const loc of ids) {
      for (const [name, t] of await source.clockPeople(loc, ...period)) tabit.set(name, t);
      for (const r of await source.rawShifts(loc, ...period)) {
        if (!inDepartment(r.department, department)) continue;
        if (!r.clockIn || !r.clockOut) {
          missingClockOut++;
          continue;
        }
        const h = (Date.parse(r.clockOut.replace(' ', 'T')) - Date.parse(r.clockIn.replace(' ', 'T'))) / 3.6e6;
        if (!(h > 0)) continue;
        if (r.employeeId == null) {
          const u = unlinked.get(r.employeeName) || { name: r.employeeName, department: r.department, hours: 0, days: new Set() };
          u.hours += h;
          u.days.add(r.date);
          unlinked.set(r.employeeName, u);
          continue;
        }
        const w = worked.get(String(r.employeeId)) || { hours: 0, days: new Set(), byRole: new Map(), department: r.department, clockName: r.employeeName };
        w.hours += h;
        w.days.add(r.date);
        const role = r.roleName || '—';
        w.byRole.set(role, (w.byRole.get(role) || 0) + h);
        worked.set(String(r.employeeId), w);
      }
    }
  }
  const workedOnly = period && (p.workedOnly !== false || department);
  const rows = (await source.employees(ids)).filter(
    (e) =>
      (!workedOnly || worked.has(String(e.id))) &&
      (want == null || e.active === want) &&
      (!text || String(e.name || '').toLowerCase().includes(text)) &&
      (!role || e.roles.some((r) => r.role.includes(role)) || e.roleNames.some((r) => r.includes(role))),
  );
  // Tabit's own total and error days of a person (by the clock name): shown next to our hours so the two can be compared
  const tabitOf = (name) => {
    const t = name ? tabit.get(name) : null;
    return t ? { tabitHours: t.tabitHours, overlapDates: t.overlapDates, noEntryDates: t.noEntryDates, noExitDates: t.noExitDates } : {};
  };
  const max = Math.min(Math.max(Number(p.limit) || 150, 1), 300);
  // owner's rule (2026-10-29): a new employee = worked in the period and has no employee number in the payroll software
  // (Micpal) = has not handed in form 101 yet. A location where no one has a number is not linked (e.g. no ID numbers in
  // the admin): there nobody is called new. A contractor (קבלן, not in the payroll) is never new (owner 2026-10-29).
  // the payroll-software number of every row (owner 2026-12-03: on every employee list, always): the admin's ID link on
  // the row, else the cross list's link (by ID, or by the name = a guess)
  const cross = await payrollNumbersOf(ids);
  const software = await payrollSoftwareOf(access);
  const numberRow = (e) => numberOf(e, cross);
  const hasNumber = (e) => !!numberRow(e).employeeNumber;
  const all = period ? await source.employees(ids) : [];
  const linkedLocs = new Set(all.filter((e) => hasNumber(e)).map((e) => e.locationId));
  const isNew = (e) => (e.contractor ? false : linkedLocs.has(e.locationId) ? worked.has(String(e.id)) && !hasNumber(e) : null);
  const byRole = new Map();
  for (const e of rows)
    for (const r of e.roles) {
      const g = byRole.get(r.role) || { role: r.role, employees: 0, rated: 0, sum: 0, min: null, max: null };
      g.employees++;
      if (r.hourlyRate != null) {
        g.rated++;
        g.sum += r.hourlyRate;
        g.min = g.min == null ? r.hourlyRate : Math.min(g.min, r.hourlyRate);
        g.max = g.max == null ? r.hourlyRate : Math.max(g.max, r.hourlyRate);
      }
      byRole.set(r.role, g);
    }
  return {
    source: 'Allegro employees (/employees); wages as set in the admin Employees page',
    note: 'wage = the hourly rate for hourly_* types, a monthly amount for global_* (then hourlyRate is null); hourly_min_* = the minimum wage; *_net = the wage is net. Gross wages, not the employer cost. employeeNumber = the number in the payroll software (payrollSoftware: מיכפל / שקלולית) — show it in every list; numberBy "name" = linked by the name only (a guess); null = no number yet (no form 101)',
    withNumber: rows.filter((e) => hasNumber(e)).length,
    filter: { active: want == null ? 'all' : want, q: p.q || null, role, department },
    count: rows.length,
    shown: Math.min(rows.length, max),
    byRole: [...byRole.values()]
      .sort((a, b) => b.employees - a.employees)
      .map((g) => ({ role: g.role, employees: g.employees, avgHourlyRate: g.rated ? Math.round((g.sum / g.rated) * 100) / 100 : null, minHourlyRate: g.min, maxHourlyRate: g.max })),
    employees: rows.slice(0, max).map((e) => ({
      name: e.name,
      location: names.get(e.locationId) ?? e.locationId,
      locationId: e.locationId,
      active: e.active,
      contractor: e.contractor,
      wageType: e.wageType,
      wage: e.wage,
      hourlyRate: e.hourlyRate,
      roles: e.roles,
      employeeNumber: numberRow(e).employeeNumber,
      numberBy: numberRow(e).numberBy,
      payrollSoftware: software.get(e.locationId) || 'מיכפל',
      hasPayrollNumber: hasNumber(e),
      ...(period ? { ...workedOut(worked.get(String(e.id)), e), department: worked.get(String(e.id))?.department ?? null, ...tabitOf(worked.get(String(e.id))?.clockName), newEmployee: isNew(e) } : {}),
    })),
    ...(period
      ? {
          period: { from: period[0], to: period[1] },
          workedOnly: !!workedOnly,
          clockSource: 'Tabit clock times via Allegro (/shifts/raw), linked to the employee by Allegro (clock id → phone → name); raw clock hours, before the payroll rules',
          departmentRule:
            "department = the Tabit clock app the person punched on ('kitchen' / 'floor' where the branch has one app per department — Raanana; null elsewhere), NOT the role word: a person with department 'kitchen' IS a kitchen employee even when every punch is בלת\"מ (a punch with no planned role). hoursWorked = every punched pair once; tabitHours = Tabit's own month total, which counts a day punched twice (overlapDates) TWICE and a day with exits only (noEntryDates) as 0 — when the two differ, show both and name those days; neither is 'wrong'",
          unlinkedClockNames: [...unlinked.values()].map((u) => ({ name: u.name, department: u.department, hours: Math.round(u.hours * 100) / 100, days: u.days.size, ...tabitOf(u.name) })),
          missingClockOut,
          // a clock name with no employee record has no number either → new too
          newEmployees: {
            rule: 'worked in the period, is not a contractor (קבלן) and has no employee number in Micpal (form 101 not handed in yet)',
            count: rows.filter((e) => isNew(e)).length + unlinked.size,
            names: [...rows.filter((e) => isNew(e)).map((e) => e.name), ...[...unlinked.keys()].map((n) => `${n} (not in the employees list)`)],
            notLinkedLocations: ids.filter((id) => !linkedLocs.has(String(id))).map((id) => names.get(String(id)) ?? id),
          },
        }
      : {}),
  };
}
// hours and days worked in the period, per role of the clock rows, with the wage of that role
function workedOut(w, e) {
  if (!w) return { hoursWorked: 0, daysWorked: 0, workedByRole: [] };
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    hoursWorked: r2(w.hours),
    daysWorked: w.days.size,
    workedByRole: [...w.byRole.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([role, h]) => {
        const rr = e.roles.find((x) => x.role === role);
        return { role, hours: r2(h), hourlyRate: rr ? rr.hourlyRate : e.hourlyRate, wageType: rr?.wageType ?? e.wageType };
      }),
  };
}
// Bank data is per company and for the chain admin only. companyKeys (keys or names) → those companies; else the
// companies of the locations in scope (the picker choice, see locs).
async function bankCompanies(access, p) {
  if (!access.accounting) throw err('FORBIDDEN', 'bank data is for the chain admin and the accountant only');
  const all = await listLocations(access);
  const known = new Map();
  for (const l of all) if (l.company?.key) known.set(l.company.key, { key: l.company.key, label: l.company.label ?? l.company.key });
  const asked = p.companyKeys ?? (p.companyKey != null ? [p.companyKey] : null);
  if (asked) {
    const list = (Array.isArray(asked) ? asked : [asked]).map(String);
    const found = [...known.values()].filter((c) => list.includes(c.key) || list.includes(c.label));
    if (!found.length) throw err('BAD_REQUEST', `unknown company ${list.join(', ')}`);
    return found;
  }
  const ids = new Set(locs(access, {}));
  return [...known.values()].filter((c) => all.some((l) => ids.has(String(l.id)) && l.company?.key === c.key));
}

// The books (the Finance API) are per company and for the chain admin only (owner 2026-11-07, decision 1). The
// same company choice as the bank; the accountant does not get them yet.
async function financeCompanies(access, p) {
  if (!access.isAdmin) throw err('FORBIDDEN', 'the books (finance data) are for the chain admin only');
  return bankCompanies(access, p);
}
const finCalc = (fn) => async (a, p) => {
  const cos = await financeCompanies(a, p || {});
  cos.asked = Boolean(p?.companyKeys || p?.companyKey); // named companies get an answer each, even without books
  return fn(cos, p || {});
};
// the legal calcs (services/legal.js): the owners' court cases, chain admin only (owner 2026-11-18)
const legalCalc = (fn) => async (a, p) => {
  if (!a.isAdmin) throw err('FORBIDDEN', 'the legal area is for the chain admin only');
  return fn(p || {});
};
const FIN_PERIOD = 'from: "YYYY-MM-DD", to?: "YYYY-MM-DD" (default today)';

// The locations in scope (see locs) and their names; without locationIds the closed restaurants are left out.
async function activeScope(access, p) {
  const all = await listLocations(access);
  const info = new Map(all.map((l) => [String(l.id), l]));
  const ids = locs(access, p).filter((id) => p.locationIds?.length || info.get(String(id))?.active !== false);
  return { ids, names: new Map(all.map((l) => [String(l.id), l.name])) };
}

function range(p) {
  if (!DATE.test(p.from || '') || !DATE.test(p.to || '')) throw err('BAD_REQUEST', 'from and to must be YYYY-MM-DD');
  if (p.from > p.to) throw err('BAD_REQUEST', 'from is after to');
  return [p.from, p.to];
}

const flagOn = (v) => v === true || v === 'true' || v === 1;
/**
 * The scope of the VAT reports (owner 2026-12-26): the restaurants in scope with their companies (Beecomm), the period, and the
 * companies whose books and archive may be read (the chain admin only; null for the others — the Beecomm part still answers).
 * CLOSED RESTAURANTS COUNT (owner, same day: "the VAT reports for April–June 2025 must include Herzliya"): unless the question names
 * restaurants, every restaurant of the companies in scope is taken, closed ones too — the picker's company choice and the planner
 * keep only the open ones, which is right for today's numbers and wrong for a past VAT period.
 */
async function vatScope(a, p) {
  const all = await listLocations(a);
  const info = new Map(all.map((l) => [String(l.id), { name: l.name, company: l.company?.label ?? null, companyKey: l.company?.key ?? null, active: l.active }]));
  const [from, to] = range(p);
  const named = p.locationIds != null || p.locationId != null;
  let locationIds = locs(a, p);
  let companies = null;
  if (a.isAdmin) {
    companies = await bankCompanies(a, p);
    if (p.companyKeys || p.companyKey) locationIds = locationIds.filter((id) => companies.some((c) => c.key === info.get(String(id))?.companyKey)); // the asked companies' restaurants
    else companies = companies.filter((c) => locationIds.some((id) => info.get(String(id))?.companyKey === c.key)); // the chosen restaurants' companies
  }
  if (!named) {
    const keys = new Set(companies ? companies.map((c) => c.key) : locationIds.map((id) => info.get(String(id))?.companyKey));
    const whole = all.filter((l) => keys.has(l.company?.key ?? null) && canLocation(a, String(l.id))).map((l) => String(l.id));
    if (whole.length) locationIds = whole;
  }
  return { locationIds, info, companies, from, to };
}

/** The calculations the model may ask for. Each result carries its period and source. */
export const CALCS = {
  sales_summary: {
    params: '{ locationIds?: string[], from: "YYYY-MM-DD", to: "YYYY-MM-DD" }',
    about: 'revenue, checks (= orders), diners, average per check and per diner for the period, compared with the same-length period before; change split into volume effect and average-spend effect',
    run: (a, p) => analytics.salesSummary(locs(a, p), ...range(p)),
  },
  sales_daily: { params: '{ locationIds?, from, to }', about: 'day by day revenue, checks, diners; missing days marked', run: (a, p) => analytics.salesDaily(locs(a, p), ...range(p)) },
  sales_by_shift: { params: '{ locationIds?, from, to }', about: 'revenue, checks, diners per shift', run: (a, p) => analytics.salesByShift(locs(a, p), ...range(p)) },
  payments_summary: {
    params: '{ locationIds?, from, to, brands?: ["VISA", "MASTERCARD", "AMEX", "DINERS"], group?: "week" | "month" }',
    about:
      'payments by type (credit, cash, Wolt, 10bis, Sodexo, Multipass, hakafa…) and card brand: charges = paid − refunded (Beecomm "סה״כ"; their total = income WITHOUT tips: card rows include the card tips, the cash row is lower by them because the workers got them in cash), share of all payments, refunds, number and average payment, service (tips); vs the same-length period before. Always: creditCards (= "credit card": VISA + MASTERCARD + AMEX + DINERS + ISRACARD + DISCOVER + MAESTRO only) and membersClub (every other brand of the credit type: the club card…, NOT Mishloha) and mishloha ("אשראי - MISHLOHA", its own group), per location (day by day up to 62 days) and in total. brands: also the sum of only these card brands (selected; selectedTotal). group: also the sums per Sunday–Saturday week or per month (byPeriod per location, byPeriodTotal over all) — every period row has total, creditCards, membersClub, mishloha, brands AND types = every payment type of that period (Wolt, 10bis, cash, הקפה, Sodexo…) with its charges, so one calc over the whole range gives any payment type month by month',
    run: (a, p) => analytics.paymentsSummary(locs(a, p), ...range(p), p.brands, p.group),
  },
  vat_report: {
    params: '{ locationIds?, companyKeys?, from, to, detail?: true, invoices?: true }  (whole months: from = the 1st, to = the last day or today; detail true = the detailed report: every card brand, חבר in full and after the 20%; invoices true ONLY when the user asks for the invoices themselves — the rows under each customer)',
    about:
      'the income for VAT per month (הכנסות למע"מ), per company and in total, every number WITH VAT: from Beecomm the credit cards (VISA, MASTERCARD, AMEX, DINERS…, each brand apart), the חבר payments (both PRIVATE LABEL BRAND brands) in full and the 80% that counts (20% = Hever\'s commission), the cash, and the other payment types that are ignored (Wolt, תן ביס, הקפה, מולטיפס… — invoiced, listed with their amounts); Wolt and תן ביס each as a line = the channel\'s income invoices in the books first + the archive (Drive) invoices missing from the books (תן ביס only: nothing in either → the Beecomm payments), with the Beecomm amount next to it for the deduction; from the books every other customer invoice and credit note of the month grouped by the customer — one row per customer with its count and total (the invoice rows only with invoices true); the register postings of the books apart, not added; the total, the VAT inside it (18/118) and the amount before VAT. The books and the archive need the chain admin',
    run: async (a, p) => {
      const scope = await vatScope(a, p);
      return vatIncome.vatReport({ ...scope, detail: flagOn(p.detail), invoices: flagOn(p.invoices) });
    },
  },
  vat_statement: {
    params: '{ locationIds?, companyKeys?, from, to, detail?: true, invoices?: true }  (whole months; detail true = the detailed report)',
    about:
      'the VAT REPORT (דוח מע"מ) per company and month = the VAT output minus the VAT input: the income for VAT (vat_report: cards + 80% of חבר + cash + Wolt + customers, with VAT) and the VAT inside it (18/118 = מע"מ עסקאות), the expenses of the month from the books (vat_input) and the input VAT the accountant posted (מע"מ תשומות, the real number), and the VAT to pay (מע"מ לתשלום = output − input); carries both full reports and their warnings (archive invoices not in the books, documents entered twice). Ask it for "דוח מע"מ", "מע"מ לתשלום", "כמה מע"מ לשלם", "עסקאות פחות תשומות"; for ONE side alone use vat_report (income) or vat_input (expenses). Chain admin only',
    run: async (a, p) => {
      if (!a.isAdmin) throw err('FORBIDDEN', 'the VAT report reads the books: the chain admin only');
      const scope = await vatScope(a, p);
      return vatStatement.vatStatement(scope, { detail: flagOn(p.detail), invoices: flagOn(p.invoices) });
    },
  },
  month_vs_last_year: {
    params: '{ locationIds?, month?: "YYYY-MM" (default this month) }',
    about:
      'the weekly performance report (owner): per restaurant and for the chain, the average income per day of the month (up to yesterday) vs the average income per day of the same month last year, the change in %, and the income of both months (last year: the whole month); days with income only (closed days not counted); income = the Z total, without tips; data since 2024',
    run: async (a, p) => {
      const { ids, names } = await activeScope(a, p);
      return analytics.monthVsLastYear(ids, p.month, todayLocal(), names);
    },
  },
  waiter_performance: {
    params: '{ locationIds?, from, to }',
    about:
      'per waiter (who opened the order in Beecomm) per restaurant: orders, income (no tips), tips and tips % of income, average order, days worked; orders without a waiter (Wolt, online) apart',
    run: async (a, p) => {
      const { ids, names } = await activeScope(a, p);
      return analytics.waiterPerformance(ids, ...range(p), names);
    },
  },
  daily_dashboard: {
    params: '{ locationIds?, date?: "YYYY-MM-DD" (default today) }',
    about:
      'the daily dashboard (owner): per restaurant and in total the income, number of diners, income per diner and refunds (זיכויים) of one business day; today live from Beecomm (the day so far, with open orders), or — when live is not available — the last stored day (date says which day); a past date from the stored data',
    run: async (a, p) => {
      const { ids, names } = await activeScope(a, p);
      return analytics.dailyDashboard(ids, p.date, todayLocal(), names);
    },
  },
  bank_summary: {
    params: '{ companyKeys?: string[], from, to, group?: "week" | "month" }',
    about:
      "the company's bank account(s): money in and out, net, the balance at the start and end and the lowest, the biggest sources and uses (action + details), day by day up to 62 days; group: per Sunday–Saturday week or per month (byPeriod) instead of day by day; vs the same-length period before. Chain admin only",
    run: async (a, p) => bank.bankSummary(await bankCompanies(a, p), ...range(p), p.group),
  },
  card_income_week: {
    params: '{ locationIds?, weekStart?: "YYYY-MM-DD" (any day of the week; default this week) }',
    about:
      'the card money expected to come in during a Sunday–Saturday week, from Beecomm and the card companies\' pay rules: creditCards (VISA + MASTERCARD + DINERS of the week before, paid by Max on Wednesday) and amex (American Express: sales of the 1st–15th paid on the 2nd of the next month, of the 16th–end on the 8th) apart, and the total; amounts without tips, the card tips apart (tips)',
    run: (a, p) => analytics.cardIncomeWeek(locs(a, p), p.weekStart, todayLocal()),
  },
  cards_vs_bank: {
    params: '{ companyKeys?, from, to }',
    about:
      'card sales in Beecomm vs the card companies\' payouts in the bank, the way they pay: per Sunday–Saturday week VISA + MASTERCARD vs Max\'s payout the next Wednesday (fee ≈ 1.6%), and per month AMEX vs American Express\'s payouts in the next month; with the difference in %. Chain admin only',
    run: async (a, p) => {
      const cos = await bankCompanies(a, p);
      const all = await listLocations(a);
      const scope = new Set(locs(a, {}));
      const of = (key) => all.filter((l) => l.company?.key === key && (p.companyKeys || p.companyKey || scope.has(String(l.id)))).map((l) => String(l.id)).filter((id) => canLocation(a, id));
      return bank.cardsVsBank(cos, of, ...range(p));
    },
  },
  bank_transactions: {
    params: '{ companyKeys?, from, to, q?: "text in the action or details, e.g. WOLT, מקס, ביטוח לאומי", side?: "credit" | "debit", order?: "amount" | "date", limit? }',
    about: 'single bank transactions (biggest or newest first) with their count and sums; filter by text and money in/out. Chain admin only',
    run: async (a, p) => bank.bankTransactions(await bankCompanies(a, p), ...range(p), { q: p.q, side: p.side, order: p.order, limit: p.limit, exportAll: p.export === true }),
  },
  sales_by_dish: { params: '{ locationIds?, from, to, limit? }', about: 'units and revenue per dish vs the previous period', run: (a, p) => analytics.salesByDish(locs(a, p), ...range(p), p.limit) },
  sales_anomalies: { params: '{ locationIds?, from, to }', about: 'days with unusual revenue vs the same weekday of the 8 weeks before, and missing days', run: (a, p) => analytics.anomalies(locs(a, p), ...range(p)) },
  labor_summary: {
    params: '{ locationIds?, from, to }',
    about: 'worked hours, sales per labor hour; with payroll access also the labor cost and the payslip gross as the Allegro admin computes them (its payroll rules; months without a saved payroll built from the Tabit reports), labor % of sales, and the hours with no wage (people named)',
    run: (a, p) => analytics.laborSummary(a, locs(a, p), ...range(p)),
  },
  planned_vs_actual_hours: { params: '{ locationIds?, from, to }', about: 'approved staffing plan hours vs worked hours per week', run: (a, p) => analytics.plannedVsActual(a, locs(a, p), ...range(p)) },
  shift_demand_recent: {
    params: '{ locationId, weekday: 0-6 (0 = Sunday), shiftCode?, weeks? }',
    about: 'demand units (diners per shift, peak hour, orders…) on the recent same weekdays',
    run: async (a, p) => {
      assertLocation(a, p.locationId);
      const rows = await recentSameWeekday(String(p.locationId), Number(p.weekday), p.shiftCode || null, Math.min(Number(p.weeks) || 8, 26), todayLocal());
      return { period: { from: rows[rows.length - 1]?.date ?? null, to: rows[0]?.date ?? null }, source: 'Beecomm via Allegro (/beecomm/orders/stored)', rows };
    },
  },
  shift_profile: {
    params: '{ locationId, weeks? }',
    about: 'the usual shift: diners and deliveries per weekday and shift (morning / evening), an EMA over the last weeks (default 8; recent weeks weigh more)',
    run: (a, p) => shiftModel.profile(a, String(p.locationId), { weeks: p.weeks }),
  },
  staffing_forecast_week: {
    params: '{ locationId, weekStart?: "YYYY-MM-DD" (a Sunday; default next week), weeks? }',
    about:
      'people needed per role in every shift of a week, without a plan: expected diners from the usual shift (EMA of the last weeks), and per role the diners per person learned from the clock times of the last weeks',
    run: (a, p) => shiftModel.forecastWeek(a, String(p.locationId), { weekStart: p.weekStart, weeks: p.weeks }),
  },
  staffing_actual: {
    params: '{ locationId, from, to, role?: "role name, e.g. מלצר" }',
    about:
      'past shifts as they really were (Tabit clock times): per role and shift the people, hours and diners per person (e.g. diners per waiter), the shifts with more or fewer people than the load needed by the usual ratio, and a summary per role; up to 92 days',
    run: (a, p) => {
      const [from, to] = range(p);
      return shiftModel.actualStaffing(a, String(p.locationId), { from, to, role: p.role, weeks: p.weeks });
    },
  },
  clock_rows: {
    params: '{ locationIds?, from, to, q?: "part of a name", role?: "role name, e.g. מלצר", shift?: "morning" | "evening", department?: "kitchen" | "floor" }',
    about:
      'the shifts themselves from the Tabit Shift clock report: one row per entry and exit (date, weekday, name, role, department, morning / evening, clock in, clock out, hours, open = a time is missing), up to 400 rows, plus a line per person (days, hours, and Tabit\'s own total tabitHours with its error days). department = the Tabit clock the person punched on (kitchen / floor in Raanana), not the role word. For "the shifts of <person>" or "who worked on <date> (evening)"',
    run: async (a, p) => {
      const names = new Map((await listLocations(a)).map((l) => [String(l.id), l.name]));
      return clockRows(locs(a, p), ...range(p), { q: p.q, role: p.role, shift: p.shift, department: p.department }, names);
    },
  },
  attendance_report: {
    params: '{ locationIds?, from, to }',
    about:
      'דיווחי נוכחות: the Tabit Shift clock report only, and its problems per location: open shifts (an entry without an exit, an exit without an entry; no exit today = still at work), no-shows (in the Tabit work plan that day but no clock times) and people who clocked in on a day they were not in the plan; each with the date, name, role and times',
    run: async (a, p) => {
      const names = new Map((await listLocations(a)).map((l) => [String(l.id), l.name]));
      return attendanceReport(locs(a, p), ...range(p), todayLocal(), names);
    },
  },
  staffing_plan_lines: {
    params: '{ planId, date?, shiftCode?, roleCode? }',
    about: 'the lines of a staffing plan with the rules, demand and calculation behind each number',
    run: async (a, p) => {
      const plan = await staffing.getPlan(a, Number(p.planId));
      const lines = plan.lines.filter((l) => (!p.date || l.date === p.date) && (!p.shiftCode || l.shiftCode === p.shiftCode) && (!p.roleCode || l.roleCode === p.roleCode));
      return { period: { from: plan.plan.weekStart, to: addDays(plan.plan.weekStart, 6) }, source: 'joya_staffing_plans (lines_json + proposal_json)', planStatus: plan.plan.status, lines, violations: plan.violations };
    },
  },
  staffing_forecast: {
    params: '{ planId, date?, shiftCode? }',
    about: 'the demand forecast of a plan and the past dates it came from',
    run: async (a, p) => {
      const plan = await staffing.getPlan(a, Number(p.planId));
      const slots = (plan.plan.forecast?.slots || []).filter((s) => (!p.date || s.date === p.date) && (!p.shiftCode || s.shiftCode === p.shiftCode));
      return { period: { from: plan.plan.weekStart, to: addDays(plan.plan.weekStart, 6) }, source: 'joya_staffing_plans.forecast_json (from Beecomm orders via Allegro)', method: 'median of the same weekday over the previous weeks', slots };
    },
  },
  staffing_rules: { params: '{ locationId }', about: 'the staffing rules that apply to a location', run: async (a, p) => ({ source: 'staffingRules (joya_settings)', rules: await staffing.listRules(a, p.locationId) }) },
  order_list: {
    params: '{ listId }',
    about: 'an order list: working lines, the original recommendation with the basis of each quantity, and the edits',
    run: async (a, p) => {
      const l = await repl.getList(a, Number(p.listId));
      return { period: { date: l.list.date }, source: 'joya_order_lists + recommendation lines', ...l };
    },
  },
  item_patterns: { params: '{ locationId }', about: 'what was learned per item from final order lists', run: async (a, p) => ({ source: 'computed from the final order lists (joya_order_lists)', patterns: await repl.getPatterns(a, String(p.locationId)) }) },
  shortages: { params: '{ locationIds?, days? }', about: 'reported shortages', run: async (a, p) => ({ source: 'joya_shortages', shortages: await repl.listShortages(a, { locationIds: locs(a, p), days: p.days || 30 }) }) },
  data_quality: { params: '{ locationIds? }', about: 'missing, stale and unmapped data per location', run: (a, p) => quality.report(a, locs(a, p)) },
  employees: {
    params: '{ locationIds?, q?: "part of a name", role?: "role name, e.g. מלצר", active?: true | false | "all" (default true), from?, to?, workedOnly?: true (default with a period) | false, department?: "kitchen" | "floor" (with a period), limit? }',
    about:
      'the employees from Allegro: name, employee number in the payroll software (employeeNumber, מיכפל / שקלולית — always shown), location, roles, wage type and wage (hourly rate, or a monthly amount for a global wage), the hourly rate per role, contractor, active; with a count and the average hourly rate per role. With from/to: only the people who worked in the period (workedOnly), each with hours and days worked, the hours per role from the Tabit clock times, the department (the Tabit clock app: kitchen / floor in Raanana) and Tabit\'s own total (tabitHours) with its error days, plus clock names not linked to an employee (with the same), and newEmployees (worked in the period with no Micpal employee number = no form 101 yet). department = "kitchen" keeps the people who punched on the kitchen clock, linked or not — the way to list "the kitchen employees of Raanana". Users with payroll access only',
    run: (a, p) => employeeList(a, p),
  },
  staff_changes: {
    params: '{ locationIds?, month?: "YYYY-MM" (default: the last full month) }',
    about:
      'manpower changes of a month (מי עזב ומי חדש, שינויים בכוח אדם): the people who clocked in the month before and not in the month (left) and the people who clocked in the month and not in the month before (new), by the Tabit clock times — each with the name and the employee number in the payroll software (מיכפל / שקלולית), the location, hours; counts. Users with payroll access only',
    run: (a, p) => staffChanges(a, p),
  },
  employee_number: {
    params: '{ q: "a person\'s name in any spelling, or an employee number", locationIds?, company?: "096" (פסטה לינה, מיכפל) | "60" (פרימיום איטליה, שקלולית), linked?: "1" | "0" | "all", all?: true (the whole cross list, no q), limit? }',
    about:
      "the employee number in the payroll software (מספר עובד במיכפל / בשקלולית, the number on the payslip and in the import file) of a person by name — any spelling, Hebrew or Latin — or the person behind a number; from the software's own employee list crossed with Allegro's employees (by ID number; else by name = a guess, linkedBy). verdict: one / several (same name in two companies, or a short name) / no_number_yet (an Allegro employee with no form 101 yet) / not_found. all: true lists everyone (linked \"0\" = the people with a number and no Allegro employee, or the reverse). Users with payroll access only",
    run: (a, p) => employeeNumber(a, p),
  },
  payroll_files: {
    params: '{ locationIds?, month?: "YYYY-MM" (default: the month before today\'s) }',
    about:
      'the payroll files of a month, made by the FULL PROCESS every time (owner): the month read again from Tabit Shift, the shifts extracted, every employee\'s payslip lines built the way the admin\'s Shifts page does, and the two files put in the owner\'s Drive folder — the payslip Excel (tlush, the page\'s format) and the Micpal / Shiklulit import file — with their links (the chat shows them under the answer), the totals, each employee (exportable or why not), and the SHIFT ISSUES: shifts with a missing clock entry or exit (employee, date, role, entry, exit, what is missing), exceptions, hour-cap warnings, employees without a payroll number or wage, new employees. Every employee carries hoursByRate (100 / 125 / 150%, rest150, breaks), tabit (the same person in Tabit\'s FINAL report, before breaks) and tabitCheck (do our hours settle with Tabit\'s: only the break rule and שבת/חג inside the 150% may differ). The problems are reported, never block the file. Nothing is saved in the admin. Users with payroll access only',
    run: (a, p) => payrollFiles(a, p),
  },
  payroll_issues: { params: '{ locationIds?, period?: "YYYY-MM", status? }', about: 'payroll preparation issues', run: async (a, p) => ({ source: 'joya_payroll_issues', issues: await payroll.listIssues(a, { locationIds: locs(a, p), period: p.period, status: p.status }) }) },
  // ── the books (Hashavshevet, allegro_finance) — chain admin only; every result carries the admin's data warnings
  finance_status: {
    params: '{ companyKeys?: string[], months?: number }',
    about: 'how complete and fresh the books are: the last sync and its data date, per month the income, purchases, salaries, general expenses, unposted entries and whether the month is complete (no high warning), the bank account(s) and the supplier balances. Read it before a finance answer, or when asked "is the bookkeeping up to date"',
    run: finCalc(fin.financeStatus),
  },
  pnl: {
    params: `{ companyKeys?, ${FIN_PERIOD}, by?: "month" | "year" | "branch" | "account" (default month), compare?: "prev_period" | "prev_year", locationIds?: string[] (branches), includeUnposted?: boolean }`,
    about: 'profit and loss from the books (דוח רווח והפסד): income, purchases (food cost), salaries, general expenses and profit per month / year / branch / account, without VAT; compare = the same rows for the period before or the same period last year, with the change. by branch also gives "No branch" (the part the books do not split) and branch_partial',
    run: finCalc(fin.pnl),
  },
  cash_position: {
    params: '{ companyKeys?, asOf?: "YYYY-MM-DD" }',
    about: 'cash today and in 30, 60 and 90 days: the bank balance (statement lines, and the running balance Hashavshevet shows), cheques out by due date (next 30 / 31–60 / 61–90 / later), cheques due and not cleared, open customer invoices by due date, and the projected balance',
    run: finCalc(fin.cashPosition),
  },
  branch_costs: {
    params: `{ companyKeys?, ${FIN_PERIOD} (up to 400 days), locationIds? }`,
    about: 'food cost % and labor cost % per branch per month: revenue (the books, or Beecomm without VAT when the books have no branch), food cost (purchases of the branch in the books), the admin labor cost and payslip gross (saved payroll or Tabit), and their % of revenue',
    run: finCalc(fin.branchCosts),
  },
  sales_vs_books: {
    params: `{ companyKeys?, ${FIN_PERIOD} (up to 400 days), locationIds? }`,
    about: 'the sales system (Beecomm, without VAT) compared with the income posted in the books, per month and branch, with a company total row and the difference in ₪ and %',
    run: finCalc(fin.salesVsBooks),
  },
  spending: {
    params: `{ companyKeys?, ${FIN_PERIOD}, by?: "supplier" (default) | "account" | "group", top?: number (default 20, 0 = all), compare?: "prev_period" | "prev_year", locationIds? }`,
    about: 'top suppliers (supplier invoices with VAT) or spending by expense account / group (without VAT), biggest first, with the total; compare = each row vs the period before or last year (previous, change, changePct)',
    run: finCalc(fin.spending),
  },
  aging: {
    params: '{ companyKeys?, side: "suppliers" | "customers", asOf?, excludeGroupCompanies?: boolean, q?: "part of a name", account?: "account key", limit? }',
    about: 'debts with age (גיול חובות): per supplier (what the company owes) or per customer (what they owe), the balance and the open items in buckets current / 1-30 / 31-60 / 61-90 / 90+ days by due date, the biggest first, with totals; the supplier side carries supplier_balances_suspect when the balances look wrong',
    run: finCalc(fin.aging),
  },
  intercompany: {
    params: '{ companyKeys?, asOf?, from? }',
    about: 'loans and money between group companies, shareholders and related parties: the balance of each listed account (plus = they owe the company) and its movement; one side only, the other company is not loaded',
    run: finCalc(fin.intercompany),
  },
  trial_balance: {
    params: '{ companyKeys?, asOf?: "YYYY-MM-DD" (default today), from?: "YYYY-MM-DD" (then the movement of from..asOf and the opening balance), group?: "500,700" (account groups), q?: "part of a name", limit? }',
    about: 'trial balance (מאזן בוחן): debit, credit and balance per account up to a date, with totals (debit = credit) and whether it balances; a group or a name narrows the list',
    run: finCalc(fin.trialBalance),
  },
  account_card: {
    params: `{ companyKeys?, account?: "account key, e.g. 500059", q?: "part of the account name" (one of the two), ${FIN_PERIOD}, includeUnposted?, limit?, offset? }`,
    about: 'the account card (כרטסת) of one account: every line of the period with date, entry, counter account, debit, credit and running balance, the opening and closing balance; several accounts match a name → ambiguous with the matches (ask which one)',
    run: finCalc(fin.accountCard),
  },
  journal_search: {
    params: '{ companyKeys?, from?, to?, batch?: number, reference?: number, account?: "account key", type?: "entry type, e.g. ח18", q?: "text in the description or names", posted?: "0" | "1", limit? }  |  { companyKeys?, year: number, transId: number }  (one entry)',
    about: 'journal entries (פקודות יומן) by batch, reference, date, account, type or text, with amount and accounts; or one entry (year + transId) with its lines, document and cheque',
    run: finCalc(fin.journalSearch),
  },
  bank_reconciliation: {
    params: '{ companyKeys?, account?: "bank account key" }',
    about: 'bank reconciliation (התאמת בנקים) from the books: the bank statement balance vs the book balance per bank account, the open (unmatched) amounts and lines on both sides with their age, the matched amounts that should be equal, and the gap',
    run: finCalc(fin.bankReconciliation),
  },
  bank_recon_report: {
    params: `{ companyKeys?, account?: "bank account key", from?: "YYYY-MM-DD" (default 1 January of to's year), to?: "YYYY-MM-DD" (default today), kind?: "cheque" | "transfer" | "card" | "direct_debit" | "deposit" | "fee" | "authorities" | "salary" | "other" (one or a comma list), party?: "a supplier / payee / counter account: the account key or a part of the name", q?: "any text (details, description, references)", amount?: number (exact), sections?: "bankOpen,bookOpen,bookFutureMatched,chequesCleared,chequesOpen" (only these), noise?: "hide" (leave out the noise: entry + cancellation pairs; old unpaid cheques are never noise — they come back as todo), older?: "show" (ALSO the open rows dated before the from date, from earlier years; by default the sections hold only the period's rows and the summary counts the older ones) }`,
    about: 'the detailed bank reconciliation report (דוח התאמת בנק מפורט) for one bank account and a period, as of its end: the summary that ties the bank balance to the book balance (open bank lines, open book lines, cheques not cleared, unexplained difference), the first rows of each section (bank without books, books without bank, cheques cleared in the period, cheques not cleared with their status) and the buttons for the full Hebrew page and the Excel file. Ask it for "דוח התאמת בנק", the three-section report, or when the user wants the report / Excel. Filters are done by the API (never filter a big report yourself): kind = the type of movement ("רק שיקים" → cheque, "העברות" → transfer, "כרטיסי אשראי" → card, "הוראות קבע" → direct_debit, "עמלות" → fee), party = one supplier / payee ("של חצרי ארזים", "מול ספק X"), q = a word that must appear, amount = one amount, sections = only some sections ("רק הצ׳קים שלא נפרעו" → chequesOpen)',
    run: finCalc(fin.bankReconReport),
  },
  bank_open_items: {
    params: '{ companyKeys?, side: "bank" | "book", minAge?: number (days), from?, to?, account?, limit? }',
    about: 'the open items of the bank reconciliation, oldest first: bank statement lines not matched to the books (side bank), or book lines of the bank account not matched to the statement (side book: cheques, transfers…)',
    run: finCalc(fin.bankOpenItems),
  },
  bank_match_suggestions: {
    params: '{ companyKeys?, days?: number (default 30), minAmount?, account?, limit? }',
    about: 'suggested matches for open bank lines: the open book lines with the same amount and direction within N days (confidence single / many); suggestions only, nothing is matched',
    run: finCalc(fin.bankMatchSuggestions),
  },
  customer_invoices: {
    params: `{ companyKeys?, ${FIN_PERIOD}, q?: "part of the customer name", account?, type?: "invoice" | "credit", limit? }`,
    about: 'customer invoices and credit notes from the books (with VAT): date, number, customer, amount, kind customer / register (the monthly register entries are not real customers); the total of the selection',
    run: finCalc(fin.customerInvoices),
  },
  supplier_invoices: {
    params: `{ companyKeys?, ${FIN_PERIOD}, q?: "part of the supplier name", account?, type?: "invoice" | "credit", includeUnposted?, limit? }`,
    about: 'supplier (expense) invoices and credit notes (minus) as the BOOKS hold them, with VAT: the invoice date, the day it was entered in Hashavshevet (entryDate), number, supplier, amount, the expense account and group, batch, description; the count and total of the selection. The books only — not Drive, not the mailbox',
    run: finCalc(fin.supplierInvoices),
  },
  statement_compare: {
    params: '{ companyKeys?, account? | q: "part of the party name" (one of the two), from, to (the statement period), theirs: { perspective: "supplier" | "customer", party?, openingBalance?, closingBalance?, rows: [{ date: "YYYY-MM-DD", reference, description, debit, credit }] }, days?: 45, tolerance?: 0.05 }',
    about: "השוואת כרטסת: a supplier's or customer's statement of us (the rows you extract from context.attachment) against our account card in the books — only the differences: onlyTheirs (in their statement, missing in our books), onlyOurs (in our books, missing in theirs), amountDiffers, matched counts, and the balance gap (theirs − ours, explained by the differences). perspective supplier = their statement of us as their customer (we owe them); customer = their statement of us as their supplier",
    run: finCalc(fin.statementCompare),
  },
  account_statement: {
    params: '{ companyKeys?, account?: "account key", q?: "part of the name" (one of the two), from?, to? }',
    about: 'the card of one supplier or customer (כרטיס ספק / לקוח): invoices, credit notes, payments and other lines of the period, the open items with their age, the balance (plus = owed) and totals; several accounts match → ambiguous (ask which one)',
    run: finCalc(fin.accountStatement),
  },
  cheques: {
    params: '{ companyKeys?, state?: "future" | "due" | "cleared" | "not_cleared", from?, to? (due dates), account?, q?: "part of the payee", number?: "a cheque number, or several comma-separated", limit? }',
    about: 'issued cheques (שיקים): payee, amount, due date, state, with totals per state and byDay = the cheques grouped by due date with each day\'s count and sum; number = one cheque by its number. state future = the cheques to be paid (שיקים לפרעון, שקלפ): Hashavshevet AND the Priority history together (source per row), and WITHOUT from/to the window is the owner\'s default — the START OF THIS MONTH to the end of the third month ahead (leave the dates out unless the user says a period); the days of the window also carry the bank balance at the end of each day (balance.kind actual = the bank\'s real closing balance up to the last bank day; expected = after it, the last real balance minus the day\'s unpaid cheques and Joya\'s planned payments) and a balance summary (lastActual, expectedEnd, lowest); the chat shows a button that OPENS the שקלפ page (the tool) — the Drive Google Sheet is built there on demand, not here. Other states (cleared = matched to the bank; not_cleared = due and not matched) are Hashavshevet only; returned cheques are not available yet',
    // the future cheques (שקלפ) answer opens the שקלפ page (the button under the answer); the Drive Google Sheet is made
    // on demand by the page's "גיליון Google בדרייב" button, not on every chat question (owner 2026-11-24)
    run: finCalc(fin.cheques),
  },
  cheques_file: {
    params: '{ from?, to? (the window of the file; without them the start of this month → the end of the third month ahead) }',
    about: 'rebuilds NOW the FIXED Google Sheet in the owner\'s Drive folder with the cheques (שיקים לפרעון) of the window — Hashavshevet\'s cheques module and the Priority history in one table, a tab per month grouped by day with a sum per day, the bank balance at the end of each day (green = real, red = expected) and a month total — and returns it: the same file and link every time (shown as a button under the answer), the window, the refresh time, the rows and the counts per source. For "קובץ השיקים", "האקסל / הגיליון של השיקים", "the cheques file / sheet", "תעדכן את קובץ השיקים". A question about the FUTURE cheques (cheques, state future) refreshes this file by itself with the same window — do not add cheques_file to it',
    run: async (a, p) => {
      if (!a.isAdmin) throw err('FORBIDDEN', 'the books (finance data) are for the chain admin only');
      const w = fin.dates(p || {}, { required: false });
      return { report: 'cheques_file', ...(await fixedSheets.refreshForAnswer('cheques', { by: a.username, from: w.from, to: w.to })), note: 'the chat shows the file button under the answer — do not write the link; the file was rebuilt for this answer (same link every time) with the cheques of window only' };
    },
  },
  priority_cheques: {
    params: '{ companyKeys?, cheque?: "a cheque number, or several comma-separated", q?: "part of the supplier name, the details or an invoice number", amount?: number, supplierAccount?, from?, to?, dateField?: "chequeDate" (default, the date on the cheque) | "payDate", limit? }',
    about: 'the cheques Pasta Lina wrote in Priority BEFORE Hashavshevet (history, April 2025 – March 2026, cheque dates up to 2029; a constant file): cheque number, supplier, the date on the cheque, the payment date, amount before withholding tax, withholding, net = the amount on the cheque, and the invoices it paid. For a cheque the books do not know (a bank line "לא נמצא בחשבשבת" / payeeSource missing or priority), "what was cheque N for", old cheques of a supplier, or a question that says Priority / פריוריטי; cheques written in Hashavshevet are in cheques',
    run: finCalc(fin.priorityCheques),
  },
  cheque_archive: {
    params: '{ companyKeys?, number?: "a cheque number, or several comma-separated", q?: "part of the payee name", amount?: number or "a,b,c", books?: "missing" (not in Hashavshevet — the cheques still to enter) | "in", named?: boolean (false = the cheques with no confirmed name), from?, to? (bank days), limit? }',
    about: 'the SCANNED CHEQUES in the Drive archive (ארכיון הצ\'קים, תמונות הצ\'קים): every cheque the bank paid since May 2025 with the name READ FROM THE PICTURE when the books and Priority had none — cheque number, bank day, amount, payee (payeeSource image = from the picture), payeeGuess (unsure), inBooks (Hashavshevet knows it today), the picture. For "the cheques not entered yet / to enter in Hashavshevet / רשימת העבודה של מנהלת החשבונות / צ\'קים שלא נרשמו" → books "missing"; for "who got cheque N" ask it together with cheques and priority_cheques; for "the unknown cheques / בלי שם / לא ודאי" → named false; for "is there a picture of cheque N / תמונת הצ\'ק" → number',
    run: finCalc(fin.chequeArchive),
  },
  vat_summary: {
    params: `{ companyKeys?, ${FIN_PERIOD} (whole months), issues?: boolean (also the 874 report runs), includeUnposted? }`,
    about: 'VAT from the BOOKS per month: sales VAT, input VAT, VAT on fixed assets, to pay (sales − input − assets), the VAT accounts and their balances; issues = also the 874 report runs with their totals by record type (not checked yet). For the Beecomm-based VAT report use vat_report instead',
    run: finCalc(fin.vatSummary),
  },
  invoice_duplicates: {
    params: `{ companyKeys?, from: "YYYY-MM-DD", to: "YYYY-MM-DD", side?: "supplier" (default) | "customer", dateField?: "date" (the invoice date, default) | "entryDate" (the day it was keyed in — "הוזנו באוקטובר"), all?: true (every distinct document with its count, not only the duplicated ones), minCount?, q?, includeUnposted?, limit? }`,
    about:
      'invoices entered MORE THAN ONCE in the books (הוזנו כפול / פעמיים, כפילויות בהזנה): one row per document — the same party account, the same document number (אסמכתא 2, else אסמכתא 1) and the same amount — with count = how many entries hold it, the dates and entry dates of each, total and extra (the amount entered too many times), biggest extra first; totals: entries, distinct documents, duplicated documents, extra entries and extra amount (with VAT). all true = every distinct document with its count. The counting is done by the books\' API — never list supplier_invoices to find duplicates yourself. The input VAT claimed too much is at most 18/118 of the extra amount (not every expense carries VAT). Chain admin only',
    run: finCalc(fin.invoiceDuplicates),
  },
  vat_input: {
    params: `{ companyKeys?, from: "YYYY-MM-DD", to: "YYYY-MM-DD" (whole months), detail?: true, invoices?: true }`,
    about:
      'the input VAT report (מע"מ תשומות) per company and month, every number WITH VAT: the supplier invoices and credit notes of the month from the books by expense group (detail true: also one row per supplier; invoices true ONLY when the user asks for the invoices themselves — every invoice under its supplier, for the file), the input VAT the accountant posted that month (the real VAT number) and 18/118 of the expenses as a reference; AND the Drive invoice archive compared with the books — the invoices that are in the archive and NOT in the books are an alert the answer must open with (their VAT is missing until they are entered). Chain admin only',
    run: finCalc((cos, p) => {
      const flag = (v) => v === true || v === 'true' || v === 1;
      const [from, to] = range(p);
      return vatInput.vatInput(cos, { from, to, detail: flag(p.detail), invoices: flag(p.invoices) });
    }),
  },
  withholding: {
    params: '{ companyKeys?, from?, to?, expiring?: number (days, default 60), q?: "part of a supplier name", account? }',
    about: 'tax deducted at source (ניכוי במקור): per supplier the payments, the amount deducted and its %; the suppliers\' withholding certificates with their end date and state (valid / expiring / expired) and how many have none',
    run: finCalc(fin.withholding),
  },
  allocation_numbers: {
    params: `{ companyKeys?, ${FIN_PERIOD}, missingOnly?: boolean, minAmount?: number, account?, limit? }`,
    about: 'allocation numbers (מספרי הקצאה) on supplier invoices: which invoices are over the legal limit of their date and need one (required), which have a real number (ok), which are missing or suspect; counts for the period',
    run: finCalc(fin.allocationNumbers),
  },
  latest_invoices: {
    params: '{ limit?: number (default 20, the newest found), days?: number (found in the last N days, today included), since?, until? (FOUND days, YYYY-MM-DD, Israel time), company?: "part of a company name of ours (פסטה לינה, אן-קור…)", direction?: "expense" | "income", mailbox?: "main" (the accountant\'s mailbox) | "an email address", unmatched?: "hide" | "only" (invoices of no company of ours), q?: "part of the supplier / customer name or an invoice number" }',
    about: 'the LATEST INVOICES THE INVOICE AGENT FOUND in the mailboxes and filed in Drive, newest FOUND first — sorted by the time the agent found them, NOT by the date on the invoice: found time, our company, expense / income, the supplier or customer, number, total, the invoice date, the mailbox, the books flag, the file link; plus how many were found per day and the time of the last one. Every company the agent knows (the restaurants and the owner\'s other companies) and the unmatched ones. Not per company (no companyKeys) and not the books',
    run: async (a, p) => {
      if (!a.isAdmin) throw err('FORBIDDEN', 'the invoices the agent found are for the chain admin only');
      return fin.latestInvoices(p || {});
    },
  },
  drive_invoices: {
    params: '{ company?: "part of our company\'s name (פסטה לינה, אן-קור…)", direction?: "expense" (invoices suppliers sent us) | "income" (invoices we issued), party?: "part of the supplier / customer name, or its tax id", number?: "an invoice number", q?: "words: a party name or an invoice number", from?, to? (invoice dates, YYYY-MM-DD), unmatched?: "only" | "hide", limit?: number (files, default 40) }',
    about: 'the INVOICE ARCHIVE IN GOOGLE DRIVE that the invoice agent keeps — browse and navigate it: with nothing → the companies with their counts (expense / income, how many suppliers / customers, totals, first and last invoice, when the last was filed); with a company → its suppliers and customers (the party folders) with counts and totals; with a party, a number or words → the invoice FILES themselves (number, date, total, pages and how they were checked, same-number flags, the books flag) each with a link that opens the PDF in Joya. For "show me the invoices of <supplier> in Drive", "open invoice 20558", "which suppliers have invoices in the archive", "how is the invoices folder built", "find the invoice file of …". Not the books (supplier_invoices), not "the latest found" (latest_invoices), not "which are not booked" (missing_invoices)',
    run: async (a, p) => {
      if (!a.isAdmin) throw err('FORBIDDEN', 'the invoice archive is for the chain admin only');
      return fin.driveInvoices(p || {});
    },
  },
  invoice_tracking: {
    params: '{ companyKeys?, from?, to? (invoice dates; default this year to today), party?: "part of the supplier name", q?: "a supplier name, an invoice number or an allocation number", limit?: number (unmatched rows per side, default 20) }',
    about: 'SUPPLIER INVOICE TRACKING (מעקב חשבוניות ספקים): the supplier invoices the invoice agent filed in Drive against the supplier invoices in the books, side by side — number, allocation number (מס\' הקצאה), date and sum on each side (the books\' number is אסמכתא 2). The match: the allocation number first, else the number (3+ last digits equal) + the date + the sum. Returns the counts and sums (matched / in Drive only / in the books only), a few unmatched rows and the dedicated PAGE (the chat shows it as a button). For "מעקב חשבוניות ספקים", "פתח את דף מעקב החשבוניות", "התאמת חשבוניות מהדרייב מול הספרים לפי מספר הקצאה", "invoice tracking page". Not missing_invoices (that one is the per-channel booked / not-booked check with its own rule)',
    run: finCalc(fin.invoiceTracking),
  },
  missing_invoices: {
    params: '{ companyKeys?, from?, to? (invoice dates; default this year to today), direction?: "expense" | "income", status?: "not_booked" | "pending" | "amount_differs" | "no_account" | "booked" | "all" (default all; several: "not_booked,amount_differs"), q?: "part of a supplier / customer name or an invoice number", channels?: ["drive"] (default every channel), limit? }',
    about: "invoices that are NOT booked yet in Hashavshevet (and the ones that are), checked channel by channel — the answer is one part per channel. Channels today: drive = every invoice that reached the accountant's mailbox (filed in Drive by the invoice agent), matched with the books and flagged there; more channels later (bank debits without an invoice…). Per channel: counts and totals per status (booked / pending / not_booked / amount_differs / no_account), the rows asked for, and how many book entries of the period have no document in that channel",
    run: finCalc(fin.missingInvoices),
  },
  payroll_check: {
    params: '{ companyKeys?, month: "YYYY-MM", locationIds? }',
    about: 'the salary expense posted in the books (group 720) against the payslip gross of the admin payroll (saved, or built from Tabit), per branch for one month, with the difference; the books have no 2026 salaries (no_salary_expense)',
    run: finCalc(fin.payrollCheck),
  },
  exceptions: {
    params: '{ companyKeys?, type?: "unposted" | "future_dated" | "possible_duplicate" | "missing_branch", from?, to? (default this year), limit? }',
    about: 'exceptions in the books (חריגים): entries not posted, entries dated in the future, possible duplicate entries (same accounts, amount and reference), expense lines without a branch; counts per type. "Wrong account" has no rule yet',
    run: finCalc(fin.exceptions),
  },
  change_history: {
    params: `{ companyKeys?, ${FIN_PERIOD}, kind?: "account" | "login" | "sync" | "vat_run", account?, limit? }`,
    about: 'change history in Hashavshevet (מי שינה מה): changes of account details (user, date, field, old and new value), logins, 874 report runs, and what the nightly sync found changed; journal edits are not logged by Hashavshevet',
    run: finCalc(fin.changeHistory),
  },
  payments_due: {
    params: '{ companyKeys?, from?: "YYYY-MM-DD" (default today), to?: "YYYY-MM-DD" (default today + 30 days), status?: "PLANNED" | "PAID" | "CANCELLED" | "all" (default PLANNED) }',
    about: 'the planned bank transfers (תשלומים) the owner entered in the Payments chat, per company: overdue, today, thisWeek (Sunday–Saturday), upcoming and their totals; a payment is PAID only when a line of the bank file paid it (paidDate, bank); candidates = bank lines of its amount that may have paid it, to confirm on the Payments page. Not the Beecomm payments report (payments_summary), not cheques, not the bank lines themselves',
    run: async (a, p) => {
      if (!a.isAdmin) throw err('FORBIDDEN', 'payments are for the chain admin only');
      return payments.listForCalc(await bankCompanies(a, p || {}), p || {}, todayLocal());
    },
  },
  // Legal (משפטי; owner 2026-11-18): the owners' court cases from the legal archive in Drive (services/legal.js), chain admin only
  legal_cases: {
    params: '{ q?: "a party\'s name (Hebrew or Latin letters), a case number, a subject or words of the story; several spellings apart by |", status?: "open" | "closed", person?: "moti" | "itzik" (whose archive; default both), from?, to? (the dates of the case\'s papers), limit? }',
    about: 'the LIST of court cases (תיקים משפטיים, תביעות, נט המשפט) of the owners: number, name (claimant נ\' defendant), court, type, status (פתוח / סגור), a 1–2 sentence summary, the outcome, the amount, the verdict date, the last decision date, the next hearing. For "which cases are open", "all the labour cases", "the cases against <company>", "how many claims", and to find a case by a name when several may match. For the full story of ONE case use legal_case',
    run: legalCalc(legal.cases),
  },
  legal_case: {
    params: '{ q?: "the name of the claimant / the other party / the business (Hebrew or Latin letters; several spellings apart by |)", number?: "the case number, e.g. 68499-05-26", person?: "moti" | "itzik", papers?: "all" (every paper the AI read, with longer descriptions — only when the user asks for all the papers / the full file) }',
    about: 'ONE court case in full: the story (history: who sued whom, about what, the steps and decisions with dates), the parties, the outcome and the amount, the VERDICT (פסק דין — what was ruled), the LAST DECISION (ההחלטה האחרונה), the NEXT HEARING and the hearings list (הדיון הבא), and the key papers with a description and a link to each PDF. For "what was the story with <name>", "מה הסיפור עם <שם>", "what was the verdict", "מה פסק הדין", "what is the last decision", "when is the next hearing in the <name> case", "how much was claimed / awarded". Finds the case by a name even in another spelling or in Latin letters',
    run: legalCalc(legal.caseStory),
  },
  legal_hearings: {
    params: '{ from?: "YYYY-MM-DD" (default today), to?: "YYYY-MM-DD", person?: "moti" | "itzik", cancelled?: boolean (also the cancelled / moved ones) }',
    about: 'the HEARINGS (דיונים) ahead over ALL the court cases, by date: the court\'s own hearing list (date, hour, kind, judge, hall) merged with the hearings the decisions, protocols and summons set or moved (each with the paper that set it), and the disagreements to check. For "when is the next hearing" (no case named), "which hearings do we have this month", "מה הדיונים הקרובים", "what is coming up in court", "לוח הדיונים"',
    run: legalCalc(legal.hearings),
  },
  legal_tasks: {
    params: '{ from?: "YYYY-MM-DD" (default today; a few weeks back for overdue ones), to?: "YYYY-MM-DD", person?: "moti" | "itzik", done?: boolean (also the tasks marked done) }',
    about: 'the TASKS (משימות) the court decisions set over the OPEN cases, by date: deadlines a party must meet (file a reply, deposit a sum, hand in documents — who: our side / the other side / both), follow-up dates the court set, with the paper and its sentence, and whether a user marked the task done. For "what do we have to do", "מה המשימות / המטלות הפתוחות", "what must be filed this month", "מה צריך להגיש עד סוף החודש", "לוח הזמנים המשפטי", "did we miss anything"',
    run: legalCalc(legal.tasks),
  },
  legal_documents: {
    params: '{ q?: "words of the paper\'s type, sender or description", number?: "a case number (only that case)", type?: "a paper type, e.g. פסק דין, החלטה, כתב תביעה, כתב הגנה, פרוטוקול", key?: boolean (true = only the papers the AI read), person?, from?, to? (the paper\'s date), limit? }',
    about: 'court PAPERS by words, over all cases or inside one case, newest first, each with its description and a link to the PDF. For "all the verdicts", "the decisions of the last month", "the protocol of the hearing in case X", "find the paper about <words>", "give me the statement of claim of <case>"',
    run: legalCalc(legal.documents),
  },
  legal_document: {
    params: '{ documentId?: number (a documentID from legal_case / legal_documents), number?: "a case number" + which?: "verdict" | "last_decision" | "claim" | "defence" }',
    about: 'the FULL TEXT of one court paper (up to ~30,000 characters; a scan is read by OCR), to answer a detailed question the short description does not answer: "what exactly does the verdict say about <topic>", "מה כתוב בפסק הדין על …", "what are the claims in the statement of claim", "quote the operative part". Needs the case number (from the question, the earlier answer, or plan legal_case first in an earlier turn) — at most 2 per request, the texts are long',
    run: legalCalc(legal.documentText),
  },
  team_rules: { params: '{ area?: "STOCK|MANPOWER|PERFORMANCE|BANK|ACCOUNTING|PAYMENTS|LEGAL" }', about: 'the team rules the chain admin added from the chat (id, text, area; area null = all areas)', run: async (a, p) => ({ source: 'teamRules (joya_settings)', rules: await teamRules(p.area || null) }) },
  pending_decisions: { params: '{ locationIds? }', about: 'drafts waiting for approval, open payroll issues, recent shortages per location', run: async (a, p) => ({ source: 'joya_* status columns', pending: await work.pending(a, locs(a, p)) }) },
};

export function catalogue() {
  return Object.entries(CALCS).map(([name, c]) => ({ name, group: groupOf(name), params: c.params, about: c.about }));
}

// ---------------------------------------------------------------- requests (user side)

// the attachment's text stays on the server (it can be 150k characters); the client gets what it is
const metaForClient = (m) => (m?.attachment ? { ...m, attachment: { ...m.attachment, text: undefined } } : m);

// A stored result whose `source` is an object (the VAT report of 2026-12-26 before its fix) is read as `sources`: the chat shows
// `source` as text, and an object there crashed the page (React error 31) on every reload of that chat.
const fixCalcs = (list) => list.map((c) => (c?.result?.source && typeof c.result.source === 'object' ? { ...c, result: { ...c.result, source: undefined, sources: c.result.source } } : c));
const shape = (r) => ({
  id: r.id,
  username: r.username,
  locationId: r.location_id,
  contextKind: r.context_kind,
  contextId: r.context_id,
  question: r.question,
  status: r.status,
  calcs: fixCalcs(parseJson(r.calcs_json) || []),
  answer: r.answer_text,
  proposal: parseJson(r.proposal_json),
  proposalStatus: r.proposal_status,
  error: r.error,
  meta: metaForClient(parseJson(r.meta_json)),
  lang: r.lang,
  createdAt: r.created_at,
  answeredAt: r.answered_at,
});

// the main-menu areas; a question asked in one is context AREA + the area's number
// 8 = the GM chat (owner 2026-12-03): cross-area questions, chain admin only; the question goes to the GM member with every calc
// 2026-12-05 (owner: "remove all the sections and have only one: chat"): the app has ONE chat, area 8 (CHAT, every user; the CEO of the
// AI team reads every question). Areas 1–7 are closed (their history was deleted on production that day); their names stay for the
// team rules' area values and the eval contexts.
export const AREAS = { 1: 'STOCK', 2: 'MANPOWER', 3: 'PERFORMANCE', 4: 'BANK', 5: 'ACCOUNTING', 6: 'PAYMENTS', 7: 'LEGAL', 8: 'CHAT' };
export const CHAT_AREA = 8;
// the calculations of the accounting area — the only ones the accountant may run (supplier invoices: later, from an
// uploaded Excel file — owner 2026-10-31)
const ACCOUNTANT_CALCS = new Set(['team_rules', 'vat_report', 'cards_vs_bank', 'bank_summary', 'bank_transactions', 'payments_summary', 'card_income_week', 'sales_summary', 'sales_daily']);
// the books (the Finance API): chain admin only (owner 2026-11-07); the accountant may get them later by adding them to ACCOUNTANT_CALCS
export const FINANCE_CALCS = new Set(['finance_status', 'pnl', 'cash_position', 'branch_costs', 'sales_vs_books', 'spending', 'aging', 'intercompany', 'trial_balance', 'account_card', 'journal_search', 'bank_reconciliation', 'bank_recon_report', 'bank_open_items', 'bank_match_suggestions', 'customer_invoices', 'supplier_invoices', 'statement_compare', 'account_statement', 'cheques', 'priority_cheques', 'cheque_archive', 'cheques_file', 'vat_summary', 'vat_input', 'vat_statement', 'invoice_duplicates', 'withholding', 'allocation_numbers', 'missing_invoices', 'latest_invoices', 'drive_invoices', 'invoice_tracking', 'payroll_check', 'exceptions', 'change_history', 'payments_due']);
// the owners' court cases (services/legal.js): chain admin only (owner 2026-11-18)
export const LEGAL_CALCS = new Set(['legal_cases', 'legal_case', 'legal_hearings', 'legal_tasks', 'legal_documents', 'legal_document']);
export const mayRun = (access, name) => (FINANCE_CALCS.has(name) || LEGAL_CALCS.has(name) ? !!access.isAdmin : access.role !== 'ACCOUNTANT' || ACCOUNTANT_CALCS.has(name));

// ---------------------------------------------------------------- team rules
// Lasting rules for the AI team, given in the chat by the chain admin ("from now on…", "כלל חדש: …"). The planner
// proposes the rule (proposal TEAM_RULE), it is saved only on Apply, and every later request of its area gets it
// (context.teamRules → the runner puts it in <team_rules>). A JSON document in joya_settings: [{ id, text, area, by, at }].
const TEAM_RULES = 'teamRules';
const MAX_RULES = 60;
const MAX_RULE_CHARS = 600;
const RULE_AREAS = new Set(Object.values(AREAS));

/** The rules for an area: those of the area and those for all areas (area null). No area given = all the rules. */
export async function teamRules(area = null) {
  const all = await getConfig(TEAM_RULES, []);
  return (Array.isArray(all) ? all : []).filter((r) => !area || !r.area || r.area === area).map((r) => ({ id: r.id, text: r.text, area: r.area ?? null, by: r.by ?? null, at: r.at ?? null }));
}

/** The planner's rule change → a checked proposal. Only the chain admin may change the team's rules. */
// the team rules = how the HQ behaves: the super admin's alone (owner 2026-12-05); a plain admin gets this message in the answer
const SUPER_ONLY = 'only the super admin can change how the HQ works (the team rules)';
async function checkRule(access, rule, requestArea) {
  if (!access.superAdmin) throw err('FORBIDDEN', SUPER_ONLY);
  const op = rule?.op;
  if (!['add', 'edit', 'remove'].includes(op)) throw err('BAD_REQUEST', 'unknown rule change');
  const all = await teamRules();
  const area = rule.area === undefined ? requestArea ?? null : rule.area || null;
  if (area && !RULE_AREAS.has(area)) throw err('BAD_REQUEST', `unknown area ${area}`);
  const text = String(rule.text ?? '').trim();
  if (op !== 'remove' && !text) throw err('BAD_REQUEST', 'the rule has no text');
  if (text.length > MAX_RULE_CHARS) throw err('BAD_REQUEST', `a rule may have at most ${MAX_RULE_CHARS} characters`);
  if (op === 'add') {
    if (all.length >= MAX_RULES) throw err('CONFLICT', `there are already ${MAX_RULES} rules: remove one first`);
    return { type: 'TEAM_RULE', op, rule: { text, area } };
  }
  const before = all.find((r) => Number(r.id) === Number(rule.id));
  if (!before) throw err('NOT_FOUND', `there is no rule ${rule.id}`);
  if (op === 'remove') return { type: 'TEAM_RULE', op, rule: before, before };
  return { type: 'TEAM_RULE', op, rule: { id: before.id, text, area: rule.area === undefined ? before.area : area }, before };
}

/** The rule list after one approved change (pure): { rules, saved }. */
export function changeRules(list, p, by, at = new Date().toISOString()) {
  const rules = Array.isArray(list) ? list : [];
  if (p.op === 'add') {
    if (rules.length >= MAX_RULES) throw err('CONFLICT', `there are already ${MAX_RULES} rules: remove one first`);
    const saved = { id: rules.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1, text: p.rule.text, area: p.rule.area ?? null, by, at };
    return { rules: [...rules, saved], saved };
  }
  const i = rules.findIndex((r) => Number(r.id) === Number(p.rule.id));
  if (i < 0) throw err('CONFLICT', `rule ${p.rule.id} was already removed`);
  if (p.op === 'remove') return { rules: rules.filter((_, k) => k !== i), saved: null };
  const saved = { ...rules[i], text: p.rule.text, area: p.rule.area ?? null, by, at };
  return { rules: rules.map((r, k) => (k === i ? saved : r)), saved };
}

async function applyRule(access, p) {
  if (!access.superAdmin) throw err('FORBIDDEN', SUPER_ONLY);
  let saved = null;
  await updateConfig(TEAM_RULES, [], access.username, (list) => {
    const out = changeRules(list, p, access.username);
    saved = out.saved;
    return out.rules;
  });
  await audit(access.username, 'TEAM_RULE_CHANGED', 'team_rule', saved?.id ?? p.rule.id, null, { op: p.op, text: (saved ?? p.rule).text?.slice(0, 300), area: (saved ?? p.rule).area ?? null });
  return { op: p.op, rule: saved ?? p.rule };
}

async function contextAllowed(access, kind, id) {
  if (kind === 'AREA') {
    if (!AREAS[id]) throw err('BAD_REQUEST', 'unknown area');
    // one chat for every user (its calcs are filtered by the user's access); the old areas are closed
    if (Number(id) !== CHAT_AREA) throw err('BAD_REQUEST', 'this chat area was closed — ask in the chat');
    return null;
  }
  if (kind === 'ORDER_LIST') return repl.getList(access, id);
  if (kind === 'STAFFING_PLAN') return staffing.getPlan(access, id);
  return null;
}

export async function ask(access, { question, locationId = null, companyKey = null, contextKind = 'GENERAL', contextId = null, lang = 'he', attachment = null, attachmentFrom = null, inChat = false, document = null, replyTo = null }) {
  if (!String(question || '').trim()) throw err('BAD_REQUEST', 'the question is empty');
  if (String(question).length > 2000) throw err('BAD_REQUEST', 'the question is too long');
  if (!['GENERAL', 'ORDER_LIST', 'STAFFING_PLAN', 'AREA'].includes(contextKind)) throw err('BAD_REQUEST', 'bad context');
  if (locationId != null) assertLocation(access, locationId);
  // the pinned file (owner 2026-12-31, after "the file did not reach me in this request" on the follow-up to an Excel question): the chat
  // keeps the attached file pinned, and every next question names the request that holds its text — the text is copied, nothing is parsed again
  if (!attachment && attachmentFrom != null) {
    const from = await one(`SELECT username, meta_json FROM joya_ai_requests WHERE id=:id`, { id: Number(attachmentFrom) });
    const a = from && from.username === access.username ? parseJson(from.meta_json)?.attachment : null;
    if (a?.text) attachment = { ...a, pinnedFrom: Number(attachmentFrom) };
  }
  // a company chosen in the picker (no single restaurant) is kept in meta_json.scope until the answer
  let meta = null;
  if (locationId == null && companyKey != null) {
    const key = String(companyKey);
    if (!(await listLocations(access)).some((l) => (l.company?.key ?? '') === key)) throw err('FORBIDDEN', 'no access to the requested company');
    meta = { scope: { companyKey: key } };
  }
  // a file turned into text by services/attachments.js (the chat's paperclip, POST /ai/ask-file): the planner reads it from context.attachment
  if (attachment && typeof attachment === 'object' && attachment.text) meta = { ...(meta || {}), attachment };
  if (access.role === 'ACCOUNTANT' && contextKind !== 'AREA') throw err('FORBIDDEN', 'the accountant sees the accounting area only');
  if (contextKind !== 'GENERAL') await contextAllowed(access, contextKind, contextId);
  // a reply to an earlier answer (owner 2027-01-01: "reply to an answer like in WhatsApp — several rounds within one box"): the question
  // continues THAT answer (meta.replyTo: its id and question; meta.threadRoot: the first question of the thread). The chat shows the
  // rounds inside one box; the runner gets the replied-to answer (and its stored results) in the history whatever its age.
  if (replyTo != null) {
    const to = await one(`SELECT id, username, context_kind, context_id, question, status, meta_json FROM joya_ai_requests WHERE id=:id`, { id: Number(replyTo) });
    if (!to || to.username !== access.username || to.context_kind !== contextKind || String(to.context_id ?? '') !== String(contextId ?? '')) throw err('NOT_FOUND', 'the answer to reply to was not found in this chat');
    if (to.status === 'THINKING') throw err('CONFLICT', 'that question is still being answered');
    const toMeta = parseJson(to.meta_json) || {};
    meta = { ...(meta || {}), replyTo: { id: to.id, question: String(to.question || '').slice(0, 120) }, threadRoot: Number(toMeta.threadRoot ?? to.id) };
  }
  // working directly with the legal writer on a document (owner 2026-12-05): document = { requestId } of the answer that holds the
  // document; the question goes to the writer with the Doc's current text, no CEO (meta.direct; the runner reads request.direct)
  const direct = await directOf(access, document);
  if (direct) meta = { ...(meta || {}), direct };
  // a שקלפ or bank-moves question has a page of its own (owner 2026-11-28): the answer is at once the two links — the page,
  // or "show it here in the chat" (the same question again with inChat: true, answered the normal way). Chain admin only:
  // the pages are theirs. No AI call. lib/pageChoice.js decides; the row is ANSWERED with meta.choice and no text.
  let choice = null;
  if (!inChat && !attachment && !direct && access.isAdmin) {
    const coKey = meta?.scope?.companyKey ?? (locationId != null ? (await listLocations(access)).find((l) => String(l.id) === String(locationId))?.company?.key ?? null : null);
    choice = pageChoice(question, { companyKey: coKey, today: todayLocal() });
    if (choice) meta = { ...(meta || {}), choice };
  }
  // a question about the AI team itself ("מי בצוות ה-AI", "map the team", "who are you"; owner 2026-12-04: a transparent team) is answered
  // at once from lib/teamMap.js — the text and meta.teamMap (the chat draws the team); meta.team names the GM, mode 'team'. No model.
  // the request map (owner 2026-12-05: the request types and what each makes the system do — the super admin only; anyone else asking
  // "what can you do" gets the team map): lib/requestMap.js, answered at once, no model
  const requestMap = !choice && !attachment && !direct && !!access.superAdmin && isRequestMapQuestion(question);
  const teamMap = !choice && !attachment && !direct && !requestMap && (isTeamQuestion(question) || isRequestMapQuestion(question));
  if (requestMap) meta = { ...(meta || {}), requestMap: true, team: { role: 'gm', mode: 'team', by: 'rules' } };
  if (teamMap) meta = { ...(meta || {}), teamMap: true, team: { role: 'gm', mode: 'team', by: 'rules' } };
  // an update job from the chat (owner 2027-01-02: "initiate a cron job / update process from the chat, e.g. אנא עדכן טבלת עובדים
  // מהשיפט"): the command words (shared/jobCommands.js) start the admin's job at once — no model; the row stays THINKING with the
  // progress lines while it runs (the runner skips rows with meta.job) and gets the run's summary when it ends (services/jobs.js).
  // "מה מצב העדכון" and "אילו עדכונים אפשר להריץ" are answered at once. Chain admin only: the jobs write the admin's tables.
  const jobCmd = !choice && !attachment && !direct && !requestMap && !teamMap && !inChat && access.isAdmin ? matchJobCommand(question) : null;
  if (jobCmd) meta = { ...(meta || {}), job: { kind: jobCmd.kind, key: jobCmd.job?.key ?? null, params: jobCmd.params || {} }, team: { role: 'gm', mode: 'team', by: 'rules' } };
  const id = (
    await q(`INSERT INTO joya_ai_requests (username, location_id, context_kind, context_id, question, lang, meta_json) VALUES (:u, :l, :k, :c, :qq, :lang, :m)`, {
      m: meta ? JSON.stringify(meta) : null,
      u: access.username,
      l: locationId,
      k: contextKind,
      c: contextId,
      qq: String(question).trim(),
      lang: lang === 'en' ? 'en' : 'he',
    })
  ).insertId;
  if (choice) await q(`UPDATE joya_ai_requests SET status='ANSWERED', answer_text='', answered_at=NOW() WHERE id=:id`, { id });
  if (teamMap) await q(`UPDATE joya_ai_requests SET status='ANSWERED', answer_text=:a, answered_at=NOW() WHERE id=:id`, { id, a: teamMapAnswer(lang, access) });
  if (requestMap) await q(`UPDATE joya_ai_requests SET status='ANSWERED', answer_text=:a, answered_at=NOW() WHERE id=:id`, { id, a: requestMapAnswer(lang) });
  if (jobCmd) await runJobCommand(access, id, jobCmd, lang);
  await pruneChat(access.username, contextKind, contextId);
  return getRequest(access, id);
}

const answerNow = (id, text, { thinkingOnly = false } = {}) =>
  q(`UPDATE joya_ai_requests SET status='ANSWERED', answer_text=:a, answered_at=NOW() WHERE id=:id${thinkingOnly ? " AND status='THINKING'" : ''}`, { id, a: text });

/** The chat's job command (owner 2027-01-02): list / status are answered at once; run starts the admin's job and follows it. */
async function runJobCommand(access, id, cmd, lang) {
  const job = cmd.job || null;
  try {
    if (cmd.kind === 'list') return await answerNow(id, jobs.listAnswer(await jobs.list(access), lang));
    if (cmd.kind === 'status') return await answerNow(id, jobs.statusAnswer(await jobs.state(access, job?.key || null), job, lang));
    let run;
    try {
      run = await jobs.start(access, job.key, cmd.params || {});
    } catch (e) {
      await audit(access.username, 'JOB_START_FAILED', 'job', null, job.key, { params: cmd.params, error: e.message });
      return await answerNow(id, e.code === 'CONFLICT' ? jobs.busyAnswer(job, e.message.replace(/^Allegro API: \d+ /, ''), lang) : jobs.startFailedAnswer(job, e.message, lang));
    }
    await audit(access.username, 'JOB_STARTED', 'job', null, job.key, { params: cmd.params, runId: run.id });
    await patchMeta(id, { job: { kind: 'run', key: job.key, params: cmd.params || {}, runId: run.id, startedAt: run.startedAt }, progress: { at: new Date().toISOString(), ...jobs.progressOf(run, job, lang) } }, { thinkingOnly: true, touchClaim: true });
    // not awaited: the request is returned THINKING and the chat polls it; the loop below writes the answer
    followJob(access, id, run, job, lang).catch((e) => log.error('job follow', { id, key: job.key, error: e.message }));
  } catch (e) {
    log.error('job command', { id, error: e.message });
    await answerNow(id, lang === 'en' ? `The update could not be handled: ${e.message}` : `לא הצלחתי לטפל בבקשת העדכון: ${e.message}`, { thinkingOnly: true });
  }
  return null;
}

async function followJob(access, id, run, job, lang) {
  const t0 = Date.now();
  while (Date.now() - t0 < jobs.JOB_WAIT_MS) {
    await new Promise((r) => setTimeout(r, jobs.JOB_POLL_MS));
    const row = await one(`SELECT status, meta_json FROM joya_ai_requests WHERE id=:id`, { id });
    if (!row || row.status !== 'THINKING') return;
    if ((parseJson(row.meta_json) || {}).halt) return answerNow(id, jobs.haltedAnswer(run, job, lang), { thinkingOnly: true });
    let st;
    try {
      st = await jobs.state(access, job.key);
    } catch (e) {
      log.warn('job state', { id, key: job.key, error: e.message });
      continue;
    }
    const now = [...(st.running || []), ...(st.runs || [])].find((r) => r.id === run.id);
    if (now && now.state !== 'running') {
      jobs.afterRun(now);
      await patchMeta(id, { job: { runId: now.id, state: now.state, ok: now.ok, seconds: now.seconds, summary: now.summary, result: null }, progress: null }, { thinkingOnly: true });
      return answerNow(id, jobs.doneAnswer(now, job, lang), { thinkingOnly: true });
    }
    if (!now) return answerNow(id, lang === 'en' ? `The admin no longer lists this run (it may have restarted). Ask "what is the status of the update".` : 'האדמין כבר לא מציג את הריצה הזו (אולי הופעל מחדש). שאל "מה מצב העדכון".', { thinkingOnly: true });
    await patchMeta(id, { progress: { at: new Date().toISOString(), ...jobs.progressOf(now, job, lang) } }, { thinkingOnly: true, touchClaim: true });
  }
  return answerNow(id, jobs.stillRunningAnswer(run, job, lang), { thinkingOnly: true });
}

/**
 * The document a new question works on with the legal writer: { requestId } → meta.direct { member, documentOf, document { id, title,
 * version, url } }. The request must be the user's own and hold a document (meta.document); chain admin only (the writer's access).
 */
async function directOf(access, document) {
  if (!document || typeof document !== 'object' || !document.requestId) return null;
  if (!access.isAdmin) throw err('FORBIDDEN', 'only the chain admin works with the legal writer');
  const r = await one(`SELECT id, username, meta_json FROM joya_ai_requests WHERE id=:id`, { id: Number(document.requestId) });
  if (!r || r.username !== access.username) throw err('NOT_FOUND', 'the document\'s request was not found');
  const m = parseJson(r.meta_json) || {};
  const doc = m.document || m.direct?.document || null;
  if (!doc?.id) throw err('BAD_REQUEST', 'that answer has no document to work on');
  return { member: 'drafter', documentOf: m.direct?.documentOf ?? r.id, document: { id: doc.id, title: doc.title, version: doc.version ?? 1, url: doc.url } };
}

/**
 * The legal writer's document (the runner, POST /joya/ai/runner/:id/document): the Markdown becomes the Google Doc of this dialogue in
 * the owner's Drive folder — a new Doc for a first draft, the SAME Doc (replaced in place) for a turn of the work on it — and is kept
 * on the request as meta.document { id, url, name, title, version, updatedAt, member }. answer() keeps it with the answer.
 */
export async function saveDocument(id, { title, markdown, member = 'drafter' }) {
  const r = await one(`SELECT * FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r) throw err('NOT_FOUND', 'not found');
  if (!String(markdown || '').trim()) throw err('BAD_REQUEST', 'the document is empty');
  const meta = parseJson(r.meta_json) || {};
  const prev = meta.direct?.document || null;
  const key = meta.direct?.documentOf ?? r.id;
  const made = await upsertDriveDoc({ key, id: prev?.id || null, title: String(title || prev?.title || 'מסמך משפטי').slice(0, 160), markdown: String(markdown) });
  const document = { id: made.id, url: made.url, name: made.name, title: made.title, version: made.created ? 1 : (Number(prev?.version) || 0) + 1, updatedAt: new Date().toISOString(), member, chars: String(markdown).length };
  await patchMeta(id, { document });
  return document;
}

/** The document of an answer exported from Drive as Word or PDF (the chat's buttons): { buffer, mime, fileName }. */
export async function documentFile(access, id, format) {
  const r = await one(`SELECT id, username, meta_json FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r || r.username !== access.username) throw err('NOT_FOUND', 'not found');
  const m = parseJson(r.meta_json) || {};
  const doc = m.document || m.direct?.document || null;
  if (!doc?.id) throw err('NOT_FOUND', 'this answer has no document');
  const f = await exportDriveDoc(doc.id, format);
  return { ...f, fileName: `${String(doc.title || doc.name || 'document').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80)}.${f.ext}` };
}

// Delete the questions of a chat beyond its newest CHAT_KEEP; one still being answered or with a change waiting for
// Apply is kept.
async function pruneChat(username, kind, contextId) {
  const ctx = contextId != null ? 'context_id=:c' : 'context_id IS NULL';
  const edge = await one(
    `SELECT id FROM joya_ai_requests WHERE username=:u AND context_kind=:k AND ${ctx} ORDER BY id DESC LIMIT 1 OFFSET ${CHAT_KEEP - 1}`,
    { u: username, k: kind, c: contextId },
  );
  if (!edge) return;
  await q(
    `DELETE FROM joya_ai_requests WHERE username=:u AND context_kind=:k AND ${ctx} AND id < :id
        AND status <> 'THINKING' AND (proposal_status IS NULL OR proposal_status <> 'PENDING')`,
    { u: username, k: kind, c: contextId, id: edge.id },
  );
}

export async function getRequest(access, id) {
  await failStale();
  const r = await one(`SELECT * FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r || r.username !== access.username) throw err('NOT_FOUND', 'not found');
  return shape(r);
}

// newest first; beforeId: the page of older questions (id < beforeId), for "scroll up to load more"
export async function listRequests(access, { contextKind, contextId, limit = 20, beforeId = null }) {
  await failStale();
  const before = parseInt(beforeId, 10) > 0 ? parseInt(beforeId, 10) : null;
  const rows = await q(
    `SELECT * FROM joya_ai_requests WHERE username=:u ${contextKind ? 'AND context_kind=:k' : ''} ${contextId ? 'AND context_id=:c' : ''} ${before ? 'AND id < :b' : ''} ORDER BY id DESC LIMIT ${Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100)}`,
    { u: access.username, k: contextKind, c: contextId, b: before },
  );
  return rows.map(shape);
}

/**
 * The user's own past questions of ONE chat (the section: context kind + id), newest first, no repeats — the chat field's
 * arrow-key history and grey completion (owner 2026-12-03, lib/promptHistory.js). Up to 300 questions.
 */
export async function questionHistory(access, { contextKind, contextId, limit = 300 }) {
  const rows = await q(
    `SELECT question, MAX(id) AS last FROM joya_ai_requests WHERE username=:u ${contextKind ? 'AND context_kind=:k' : ''} ${contextId ? 'AND context_id=:c' : 'AND context_id IS NULL'} GROUP BY question ORDER BY last DESC LIMIT ${Math.min(Math.max(parseInt(limit, 10) || 300, 1), 500)}`,
    { u: access.username, k: contextKind, c: contextId },
  );
  return rows.map((r) => String(r.question || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** The user accepts the proposed change: it is applied with their access, logged as via CHAT. */
export async function applyProposal(access, id) {
  const r = await getRequest(access, id);
  if (!r.proposal || r.proposalStatus !== 'PENDING') throw err('CONFLICT', 'nothing to apply');
  const p = r.proposal;
  let result;
  if (p.type === 'ORDER_OPS') result = await repl.applyOps(access, p.listId, p.ops, { via: 'CHAT' });
  else if (p.type === 'STAFFING_OPS') result = await staffing.applyOps(access, p.planId, p.ops, { via: 'CHAT' });
  else if (p.type === 'TEAM_RULE') result = await applyRule(access, p);
  else if (p.type === 'PAYMENT_OPS') result = await payments.applyOps(access, p, { via: 'CHAT' });
  else throw err('BAD_REQUEST', 'unknown proposal');
  await q(`UPDATE joya_ai_requests SET proposal_status='APPLIED' WHERE id=:id`, { id });
  await audit(access.username, 'AI_PROPOSAL_APPLIED', 'ai_request', id, r.locationId, { type: p.type });
  return { request: await getRequest(access, id), result };
}

/** The user removes one of their questions (and its answer) from the chat. */
export async function deleteRequest(access, id) {
  const r = await getRequest(access, id);
  await q(`DELETE FROM joya_ai_requests WHERE id=:id`, { id });
  await audit(access.username, 'AI_REQUEST_DELETED', 'ai_request', id, r.locationId, { question: r.question.slice(0, 200) });
}

// "Ask again" (↻): the same question is asked again as a NEW question of the chat (owner 2026-12-31: the retry used to erase the
// earlier answer and its Sheet link — a tap lost the answer). The old row stays; the new one keeps the picker scope and the attached
// file (its text too, so the new plan reads it again) and is answered the normal way. A failed question is retried the same way.
export async function retryRequest(access, id) {
  const r = await getRequest(access, id);
  if (r.status === 'THINKING') throw err('CONFLICT', 'this question is still being answered');
  const raw = await one(`SELECT location_id, context_kind, context_id, lang, meta_json FROM joya_ai_requests WHERE id=:id`, { id });
  const old = parseJson(raw?.meta_json) || {};
  const keep = { ...(old.scope ? { scope: old.scope } : {}), ...(old.attachment ? { attachment: old.attachment } : {}), ...(old.replyTo ? { replyTo: old.replyTo, threadRoot: old.threadRoot } : {}), retryOf: id };
  const newId = (
    await q(`INSERT INTO joya_ai_requests (username, location_id, context_kind, context_id, question, lang, meta_json) VALUES (:u, :l, :k, :c, :qq, :lang, :m)`, {
      u: access.username,
      l: raw.location_id,
      k: raw.context_kind,
      c: raw.context_id,
      qq: r.question,
      lang: raw.lang,
      m: JSON.stringify(keep),
    })
  ).insertId;
  await pruneChat(access.username, raw.context_kind, raw.context_id);
  return getRequest(access, newId);
}

/**
 * The user's thumbs under an answer (owner 2026-12-31: "there is no 👍 / 👎 anywhere, so wrong answers are never collected"): vote up /
 * down with an optional one-line reason, kept on the request (meta_json.feedback) — the chat history gives it to the CEO and the Writer,
 * the System page lists the 👎 of the last days, and the eval set is built from them. vote null removes it.
 */
export async function feedback(access, id, { vote = null, reason = null } = {}) {
  const r = await getRequest(access, id);
  if (r.status !== 'ANSWERED') throw err('CONFLICT', 'only an answered question takes feedback');
  if (vote != null && !['up', 'down'].includes(vote)) throw err('BAD_REQUEST', 'vote must be up or down');
  const fb = vote ? { vote, reason: reason ? String(reason).trim().slice(0, 300) || null : null, at: new Date().toISOString(), by: access.username } : null;
  await patchMeta(id, { feedback: fb });
  await audit(access.username, 'AI_FEEDBACK', 'ai_request', id, r.locationId, { vote, reason: fb?.reason ?? null });
  return getRequest(access, id);
}

/** The answers voted on in the last `days` days (the System page, chain admin): the 👎 first, with the reason, the question and the answer's start. */
export async function feedbackList(access, { days = 30, vote = null } = {}) {
  if (!access.isAdmin) throw err('FORBIDDEN', 'chain admin only');
  const d = Math.min(Math.max(parseInt(days, 10) || 30, 1), 365);
  const rows = await q(
    `SELECT id, username, question, answer_text, created_at, context_kind, context_id, JSON_EXTRACT(meta_json, '$.feedback') AS fb, JSON_EXTRACT(meta_json, '$.team.role') AS team_role
       FROM joya_ai_requests WHERE JSON_EXTRACT(meta_json, '$.feedback.vote') IS NOT NULL AND created_at >= NOW() - INTERVAL ${d} DAY
       ${vote ? 'AND JSON_UNQUOTE(JSON_EXTRACT(meta_json, \'$.feedback.vote\')) = :v' : ''}
       ORDER BY id DESC LIMIT 200`,
    { v: vote },
  );
  const list = rows.map((x) => {
    const fb = parseJson(x.fb) || {};
    return { id: x.id, username: x.username, question: x.question, answerStart: String(x.answer_text || '').slice(0, 200), askedAt: x.created_at, vote: fb.vote, reason: fb.reason ?? null, votedAt: fb.at ?? null, role: x.team_role ? String(x.team_role).replace(/"/g, '') : null };
  });
  return { days: d, up: list.filter((x) => x.vote === 'up').length, down: list.filter((x) => x.vote === 'down').length, items: list };
}

/**
 * The runner's health (owner 2026-12-31, after a bookkeeper saw "OAuth session expired" twice on 2026-12-21 and nobody was told): the
 * runner pings every RUNNER_PING_MS (`{ ok: true, ping: true }` — only `seenAt` moves) and reports a login failure of the `claude` CLI
 * (`{ ok: false, reason }`) or its next good answer (`{ ok: true }`). Kept in joya_settings 'runnerHealth'; the chat reads it through
 * runnerStatus: a banner when the runner is down or its login died, with the fix for the admin.
 */
const RUNNER_HEALTH = 'runnerHealth';
export const RUNNER_PING_MS = 30_000;
export const RUNNER_DOWN_MS = 150_000;
export async function runnerHealth({ ok = true, ping = false, reason = null } = {}) {
  const now = new Date().toISOString();
  await updateConfig(RUNNER_HEALTH, {}, 'runner', (h) => {
    const next = { ...(h || {}), seenAt: now };
    if (!ping) Object.assign(next, { ok: !!ok, reason: ok ? null : String(reason || 'unknown').slice(0, 300), at: now });
    return next;
  });
  return { ok: true };
}
export async function runnerStatus(access) {
  const h = (await getConfig(RUNNER_HEALTH, null)) || {};
  const seen = h.seenAt ? Date.now() - new Date(h.seenAt).getTime() : null;
  const down = seen == null || seen > RUNNER_DOWN_MS;
  const login = h.ok === false && /authenticat|oauth|login|logged/i.test(String(h.reason || ''));
  return {
    state: down ? 'down' : h.ok === false ? (login ? 'login' : 'error') : 'ok',
    seenAt: h.seenAt ?? null,
    // the reason only for the admin (the fix is theirs: `claude /login` on the server as root and a restart of joya-runner)
    ...(access?.isAdmin && h.ok === false ? { reason: h.reason ?? null, at: h.at ?? null } : {}),
    memory: { max: HISTORY_MAX, hours: HISTORY_HOURS },
  };
}

export async function discardProposal(access, id) {
  const r = await getRequest(access, id);
  if (r.proposalStatus !== 'PENDING') throw err('CONFLICT', 'nothing to discard');
  await q(`UPDATE joya_ai_requests SET proposal_status='DISCARDED' WHERE id=:id`, { id });
  return getRequest(access, id);
}

/**
 * Adds keys to meta_json without touching the rest (JSON_MERGE_PATCH). The runner's progress, the user's stop, a file or a document are
 * written while a long step (a computation, a Drive file) still holds the meta it read at its start — a whole-object write at its end
 * erased them, so the stop button did nothing during a long computation (owner 2026-12-26). A null value in the patch removes that key.
 */
async function patchMeta(id, patch, { thinkingOnly = false, touchClaim = false } = {}) {
  return q(`UPDATE joya_ai_requests SET meta_json = JSON_MERGE_PATCH(COALESCE(meta_json, JSON_OBJECT()), CAST(:p AS JSON))${touchClaim ? ', claimed_at=NOW()' : ''} WHERE id=:id${thinkingOnly ? " AND status='THINKING'" : ''}`, { p: JSON.stringify(patch), id });
}

// A request is stale when nothing happened for THINKING_TIMEOUT_MS: the runner's progress reports refresh claimed_at (owner 2026-12-26:
// a long answer goes on with progress in the chat instead of failing), so only a request the runner stopped reporting on fails here.
export async function failStale() {
  await q(`UPDATE joya_ai_requests SET status='FAILED', error='no answer from the AI runner in time' WHERE status='THINKING' AND created_at < :t AND (claimed_at IS NULL OR claimed_at < :t)`, {
    t: new Date(Date.now() - THINKING_TIMEOUT_MS),
  });
}

/**
 * The runner's progress (owner 2026-12-26): what was done so far and what is left, kept in meta_json.progress for the chat; the claim is
 * refreshed (a live request never goes stale); the answer carries the user's stop request (meta.halt), which the runner acts on.
 */
export async function progress(id, { stage = null, done = [], left = [], note = null, elapsedMs = null } = {}) {
  const r = await one(`SELECT status, meta_json FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r) throw err('NOT_FOUND', 'not found');
  if (r.status !== 'THINKING') return { halt: false, status: r.status };
  const meta = parseJson(r.meta_json) || {};
  const lines = (v) => (Array.isArray(v) ? v : []).slice(0, 20).map((x) => String(x).slice(0, 200));
  const progress = { at: new Date().toISOString(), stage: stage == null ? null : String(stage).slice(0, 40), done: lines(done), left: lines(left), note: note ? String(note).slice(0, 300) : null, elapsedMs: elapsedMs == null ? null : Number(elapsedMs) || 0 };
  await patchMeta(id, { progress }, { thinkingOnly: true, touchClaim: true });
  return { halt: Boolean(meta.halt) };
}

/** The user's stop button (owner 2026-12-26): the runner sees it on its next progress report and answers with what was done so far. */
export async function haltRequest(access, id) {
  const r = await one(`SELECT id, username, status, meta_json FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r || r.username !== access.username) throw err('NOT_FOUND', 'not found');
  if (r.status === 'THINKING') {
    const meta = parseJson(r.meta_json) || {};
    if (!meta.halt) await patchMeta(id, { halt: { at: new Date().toISOString(), by: access.username } }, { thinkingOnly: true });
  }
  return getRequest(access, id);
}

// ---------------------------------------------------------------- runner side (machine key)

export async function pendingForRunner() {
  await failStale();
  const rows = await q(`SELECT id FROM joya_ai_requests WHERE status='THINKING' AND (claimed_at IS NULL OR claimed_at < :t) AND (meta_json IS NULL OR JSON_EXTRACT(meta_json, '$.job') IS NULL) ORDER BY id LIMIT 10`, { t: new Date(Date.now() - 3 * 60_000) });
  return rows.map((r) => r.id);
}

export async function claim(id) {
  const r = await q(`UPDATE joya_ai_requests SET claimed_at=NOW() WHERE id=:id AND status='THINKING' AND (claimed_at IS NULL OR claimed_at < :t) AND (meta_json IS NULL OR JSON_EXTRACT(meta_json, '$.job') IS NULL)`, { id, t: new Date(Date.now() - 3 * 60_000) });
  return r.affectedRows === 1;
}

async function requestAccess(id) {
  const r = await one(`SELECT * FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r) throw err('NOT_FOUND', 'not found');
  const access = await loadAccess(r.username);
  if (!access) throw err('FORBIDDEN', 'the asking user no longer has Joya access');
  return { r, access };
}

/**
 * What the user chose in the picker when asking: one restaurant, all (active) restaurants of a company, or null =
 * all the user's. Calculations with no location of their own use it (see locs).
 */
async function scopeOf(access, r) {
  if (r.location_id != null) {
    const loc = (await listLocations(access)).find((l) => String(l.id) === String(r.location_id));
    return { kind: 'LOCATION', location: loc?.name ?? null, locationIds: [String(r.location_id)], company: loc?.company?.label ?? null, companyKey: loc?.company?.key ?? null };
  }
  const key = parseJson(r.meta_json)?.scope?.companyKey;
  if (key == null) return null;
  const inCo = (await listLocations(access)).filter((l) => (l.company?.key ?? '') === key && l.active);
  return { kind: 'COMPANY', company: inCo[0]?.company?.label ?? key, companyKey: key, locationIds: inCo.map((l) => String(l.id)) };
}

/** Everything the model needs to plan: who asks, what they may see, today, the calculations, the object in view. */
export async function contextFor(id) {
  const { r, access } = await requestAccess(id);
  return buildContext(access, r);
}

/** The answered questions just before request r, in the same chat of the same user, oldest first. */
async function chatHistory(access, r) {
  if (!r.id || !access.username) return [];
  const rows = await q(
    `SELECT id, question, calcs_json, answer_text, created_at, JSON_EXTRACT(meta_json, '$.team.role') AS team_role, JSON_UNQUOTE(JSON_EXTRACT(meta_json, '$.document.id')) AS document_id,
            JSON_EXTRACT(meta_json, '$.feedback') AS feedback, JSON_EXTRACT(meta_json, '$.team.assumed') AS assumed, JSON_EXTRACT(meta_json, '$.file.rows') AS file_rows FROM joya_ai_requests
      WHERE username=:u AND context_kind=:k AND id < :id AND status='ANSWERED'
        AND (meta_json IS NULL OR (JSON_EXTRACT(meta_json, '$.choice') IS NULL AND JSON_EXTRACT(meta_json, '$.teamMap') IS NULL AND JSON_EXTRACT(meta_json, '$.requestMap') IS NULL AND JSON_EXTRACT(meta_json, '$.job') IS NULL))
        AND created_at >= NOW() - INTERVAL ${HISTORY_HOURS} HOUR
        ${r.context_id != null ? 'AND context_id=:c' : 'AND context_id IS NULL'}
        ${r.context_kind === 'GENERAL' ? (r.location_id != null ? 'AND location_id=:l' : 'AND location_id IS NULL') : ''}
      ORDER BY id DESC LIMIT ${HISTORY_MAX}`,
    { u: access.username, k: r.context_kind, id: r.id, c: r.context_id, l: r.location_id },
  );
  const list = rows.reverse();
  // a reply (meta.replyTo): the answer it continues is part of the history whatever its age or place, marked `repliedTo`
  const replyTo = parseJson(r.meta_json)?.replyTo?.id ?? null;
  if (replyTo != null && !list.some((h) => Number(h.id) === Number(replyTo))) {
    const to = await one(
      `SELECT id, question, calcs_json, answer_text, created_at, JSON_EXTRACT(meta_json, '$.team.role') AS team_role, JSON_UNQUOTE(JSON_EXTRACT(meta_json, '$.document.id')) AS document_id,
              JSON_EXTRACT(meta_json, '$.feedback') AS feedback, JSON_EXTRACT(meta_json, '$.team.assumed') AS assumed, JSON_EXTRACT(meta_json, '$.file.rows') AS file_rows
         FROM joya_ai_requests WHERE id=:id AND username=:u AND status='ANSWERED'`,
      { id: replyTo, u: access.username },
    );
    if (to) list.unshift(to);
  }
  return list.map((h, i) => {
    const text = String(h.answer_text || '');
    const calcs = parseJson(h.calcs_json) || [];
    const fb = parseJson(h.feedback);
    const assumed = parseJson(h.assumed);
    const repliedTo = replyTo != null && Number(h.id) === Number(replyTo);
    return {
      id: h.id,
      ...(repliedTo ? { repliedTo: true } : {}),
      question: h.question,
      askedAt: h.created_at,
      calcs: calcs.map((c) => ({ calc: c.calc, params: c.params ?? {} })),
      answer: text.length > HISTORY_ANSWER_CHARS ? `${text.slice(0, HISTORY_ANSWER_CHARS)} …` : text,
      // the team member that answered it (runner/team): a short follow-up goes to the same member
      ...(h.team_role ? { role: String(h.team_role).replace(/"/g, '') } : {}),
      // the legal writer's document this turn made or changed (the writer's later turns on the same document get these as its history)
      ...(h.document_id && h.document_id !== 'null' ? { documentId: String(h.document_id) } : {}),
      // the chat's memory of results (owner 2026-12-31, after the 8-turn Beecomm table loop of 2026-12-26: "I know they exist in the chat
      // history"): the STORED results of the newest HISTORY_RESULTS earlier answers, lists cut, so a follow-up that reshapes an earlier
      // table ("add a column", "merge", "without December") reuses the numbers instead of running everything again
      ...((i >= list.length - HISTORY_RESULTS || repliedTo) && calcs.some((c) => c.result !== undefined) ? { results: compactResults(calcs) } : {}),
      // the user's thumbs on that answer (👎 with a reason = the earlier answer was wrong or not enough: the CEO and the Writer treat it as a complaint)
      ...(fb?.vote ? { feedback: { vote: fb.vote, ...(fb.reason ? { reason: String(fb.reason).slice(0, 300) } : {}) } } : {}),
      // what the CEO assumed then (period, scope…): the next question may change one of them
      ...(Array.isArray(assumed) && assumed.length ? { assumed } : {}),
      ...(h.file_rows != null ? { fileRows: Number(h.file_rows) } : {}),
    };
  });
}

// the memory of results: how many earlier answers carry their stored results, how many rows of each list, how many chars per answer
export const HISTORY_RESULTS = 3;
const HISTORY_RESULT_ROWS = 40;
const HISTORY_RESULT_CHARS = 14000;
/** The stored calcs of an earlier answer, cut for the prompt: every list keeps its first rows (and says how many it had), pageOnly dropped. */
export function compactResults(calcs) {
  const out = [];
  let used = 0;
  for (const c of calcs) {
    if (!c || c.result === undefined) continue;
    const s = JSON.stringify(c.result, (k, v) => (k === 'pageOnly' ? undefined : Array.isArray(v) && v.length > HISTORY_RESULT_ROWS ? [...v.slice(0, HISTORY_RESULT_ROWS), `… ${v.length - HISTORY_RESULT_ROWS} more rows in the stored result`] : v));
    if (used + s.length > HISTORY_RESULT_CHARS) {
      out.push({ calc: c.calc, params: c.params ?? {}, omitted: 'too big for the memory; ask the member for it again' });
      continue;
    }
    used += s.length;
    out.push({ calc: c.calc, params: c.params ?? {}, result: JSON.parse(s) });
  }
  return out;
}

/**
 * The team's usage (the System page card, chain admin): the last `days` days of answered questions per team member and
 * per model step — questions, model cost, seconds, the opinion steps — read from meta_json (no table of its own).
 */
export async function teamUsage(access, { days = 30 } = {}) {
  if (!access.isAdmin) throw err('FORBIDDEN', 'the team usage is for the chain admin only');
  const d = Math.min(365, Math.max(1, Number(days) || 30));
  const rows = await q(`SELECT meta_json, status, context_kind, context_id FROM joya_ai_requests WHERE created_at >= NOW() - INTERVAL ${d} DAY AND status IN ('ANSWERED','FAILED') AND (meta_json IS NULL OR (JSON_EXTRACT(meta_json, '$.choice') IS NULL AND JSON_EXTRACT(meta_json, '$.teamMap') IS NULL AND JSON_EXTRACT(meta_json, '$.requestMap') IS NULL AND JSON_EXTRACT(meta_json, '$.job') IS NULL))`);
  const byRole = {};
  const byModel = {};
  let total = { questions: 0, costUsd: 0, ms: 0, advice: 0, unverified: 0, failed: 0 };
  for (const r of rows) {
    const m = parseJson(r.meta_json) || {};
    const role = m.team?.role || 'gm';
    const b = (byRole[role] ??= { role, questions: 0, costUsd: 0, ms: 0, advice: 0, unverified: 0, failed: 0, modes: {} });
    for (const x of [b, total]) {
      x.questions++;
      x.costUsd += Number(m.costUsd) || 0;
      x.ms += Number(m.durationMs) || 0;
      if (m.team?.mode && m.team.mode !== 'data') x.advice++;
      if (m.unverifiedNumbers?.length) x.unverified++;
      if (r.status === 'FAILED') x.failed++;
    }
    if (m.team?.mode) b.modes[m.team.mode] = (b.modes[m.team.mode] || 0) + 1;
    for (const s of Array.isArray(m.models) ? m.models : m.model ? [{ step: 'all', model: m.model, costUsd: m.costUsd }] : []) {
      const k = `${s.step}|${s.model}`;
      const mb = (byModel[k] ??= { step: s.step, model: s.model, calls: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 });
      mb.calls++;
      mb.costUsd += Number(s.costUsd) || 0;
      mb.inputTokens += Number(s.inputTokens) || 0;
      mb.outputTokens += Number(s.outputTokens) || 0;
    }
  }
  const round = (x) => ({ ...x, costUsd: Math.round(x.costUsd * 1000) / 1000, avgCostUsd: x.questions ? Math.round((x.costUsd / x.questions) * 1000) / 1000 : 0, avgSeconds: x.questions ? Math.round(x.ms / x.questions / 100) / 10 : 0 });
  return { days: d, total: round(total), roles: Object.values(byRole).map(round).sort((a, b) => b.questions - a.questions), models: Object.values(byModel).map((x) => ({ ...x, costUsd: Math.round(x.costUsd * 1000) / 1000 })).sort((a, b) => b.costUsd - a.costUsd) };
}

/**
 * The chat this request belongs to, for the runner's live session (runner/session.js): its key (same scope as
 * chatHistory) and the ids of its earlier answered questions, newest first — so the runner sees when a question was
 * deleted or asked again and starts a new session.
 */
async function chatOf(access, r) {
  if (!r.id || !access.username) return null;
  const rows = await q(
    `SELECT id FROM joya_ai_requests
      WHERE username=:u AND context_kind=:k AND id < :id AND status='ANSWERED'
        ${r.context_id != null ? 'AND context_id=:c' : 'AND context_id IS NULL'}
        ${r.context_kind === 'GENERAL' ? (r.location_id != null ? 'AND location_id=:l' : 'AND location_id IS NULL') : ''}
      ORDER BY id DESC LIMIT 50`,
    { u: access.username, k: r.context_kind, id: r.id, c: r.context_id, l: r.location_id },
  );
  const key = [access.username, r.context_kind, r.context_id ?? '-', r.context_kind === 'GENERAL' ? (r.location_id ?? '-') : '-'].join(':');
  return { key, priorIds: rows.map((x) => Number(x.id)) };
}

async function directContext(r) {
  const d = parseJson(r.meta_json)?.direct;
  if (!d?.document?.id) return {};
  let text;
  try {
    text = await readDriveDocText(d.document.id);
  } catch (e) {
    throw err('ERROR', `the document could not be read from Drive: ${e.message}`);
  }
  return { direct: { member: d.member || 'drafter', documentOf: d.documentOf, document: { ...d.document, text } } };
}

/** The context for a request row (or a row-like object: the runner eval builds fixed contexts with it). */
export async function buildContext(access, r) {
  const today = todayLocal();
  const scope = await scopeOf(access, r);
  const locations = await listLocations(access);
  const shifts = await listShifts(access.locationIds);
  const roles = await listRoles();
  let object = null;
  if (r.context_kind === 'ORDER_LIST') {
    const l = await repl.getList(access, r.context_id);
    object = {
      kind: 'ORDER_LIST',
      list: { id: l.list.id, locationId: l.list.locationId, date: l.list.date, status: l.list.status },
      lines: l.lines.map((x) => ({ lineId: x.id, ingredientId: x.ingredientId, name: x.name, qty: x.qty, unit: x.unit, removed: x.removed, origin: x.origin, recommendedQty: x.recommended?.qty ?? null })),
      notDue: l.recommendation.filter((x) => x.section === 'NOT_DUE').map((x) => ({ ingredientId: x.ingredientId, name: x.name })),
    };
  } else if (r.context_kind === 'STAFFING_PLAN') {
    const p = await staffing.getPlan(access, r.context_id);
    object = {
      kind: 'STAFFING_PLAN',
      plan: { id: p.plan.id, locationId: p.plan.locationId, weekStart: p.plan.weekStart, status: p.plan.status },
      lines: p.lines.map((x) => ({ lineId: x.id, date: x.date, weekday: x.weekday, shiftCode: x.shiftCode, roleCode: x.roleCode, headcount: x.headcount, start: x.start, end: x.end, isPeakExtra: x.isPeakExtra, minRequired: x.minRequired })),
      rules: await staffing.listRules(access, p.plan.locationId),
    };
  }
  return {
    request: {
      id: r.id,
      question: r.question,
      lang: r.lang,
      contextKind: r.context_kind,
      contextId: r.context_id,
      locationId: r.location_id,
      // the picker choice: { kind: LOCATION | COMPANY, company?, locationIds }; absent = all the user's locations
      ...(scope ? { scope } : {}),
      ...(r.context_kind === 'AREA' ? { area: AREAS[r.context_id] } : {}),
      // a reply to an earlier answer (owner 2027-01-01): that answer is in the history, marked repliedTo
      ...(parseJson(r.meta_json)?.replyTo ? { replyTo: parseJson(r.meta_json).replyTo } : {}),
      // the work on a legal document with the writer (meta.direct): the Doc's text as it is now (hand edits in Google Docs included)
      ...(await directContext(r)),
    },
    user: { role: access.role, payroll: access.payroll, superAdmin: !!access.superAdmin },
    today,
    locations: locations.map((l) => ({ id: l.id, name: l.name, company: l.company?.label ?? null, companyKey: l.company?.key ?? null, active: l.active, isDemo: l.isDemo })),
    shifts: shifts.map((s) => ({ locationId: s.locationId, code: s.code, name: s.name, days: s.days, start: s.start, end: s.end })),
    roles: roles.map((x) => ({ code: x.code, he: x.nameHe, en: x.nameEn })),
    calculations: catalogue().filter((c) => mayRun(access, c.name)),
    // the team's lasting rules for this area (the runner gives them to the model as instructions, apart from the data)
    teamRules: (await teamRules(r.context_kind === 'AREA' ? AREAS[r.context_id] : null)).map((x) => ({ id: x.id, text: x.text, area: x.area })),
    // the earlier questions of this chat (the runner gives them apart from the data, in <history>)
    history: await chatHistory(access, r),
    // the chat for the runner's live session (not given to the model)
    chat: await chatOf(access, r),
    // the payees of earlier payments (chain admin): the planner reuses their spelling in a payment op
    ...(access.isAdmin ? { payees: (await payments.payees(scope?.companyKey ?? null, 50).catch(() => [])).map((x) => x.name) } : {}),
    limits: { maxCalcs: MAX_CALCS },
    // the text of a file attached to the question (the chat's paperclip); without the text itself in the request list
    ...(parseJson(r.meta_json)?.attachment ? { attachment: parseJson(r.meta_json).attachment } : {}),
    // a file answer (plan.file): the rows of the results go into a Google Sheet in the owner's Drive folder
    files: sheetsUnavailable() ? { sheet: false, why: sheetsUnavailable() } : { sheet: true },
    changeFormats: CHANGE_FORMATS,
    object,
  };
}

export const CHANGE_FORMATS = {
  ORDER_LIST: [
    '{ "op": "add", "ingredientId"?: number, "name"?: string, "qty"?: number, "unit"?: string, "note"?: string }',
    '{ "op": "set_qty", "lineId": number, "qty": number }',
    '{ "op": "remove", "lineId": number }',
    '{ "op": "restore", "lineId": number }',
  ],
  STAFFING_PLAN: [
    '{ "op": "add", "date": "YYYY-MM-DD", "shiftCode": string, "roleCode": string, "headcount": number, "start"?: "HH:MM", "end"?: "HH:MM" }',
    '{ "op": "set", "lineId": number, "headcount"?: number, "start"?: "HH:MM", "end"?: "HH:MM" }',
    '{ "op": "remove", "lineId": number }',
    'what-if (nothing saved, the plan diff is proposed): { "whatIf": [ { "role_code", "rule_type": "RATIO|STEPS|FIXED|MIN|MAX|PEAK_EXTRA", "demand_unit"?, "params": {…}, "shift_code"?, "days_json"?: [0-6] } ] }',
  ],
  // planned bank transfers (services/payments.js), in the plan's "payments" list — any chat, chain admin only
  PAYMENTS: [
    '{ "op": "add", "payee": string, "amount": number, "dueDate"?: "YYYY-MM-DD", "dueWeek"?: { "year": YYYY, "month": 1-12, "week": 1-4 }, "repeat"?: { "every": "month", "day"?: 1-31, "week"?: 1-4, "until"?: "YYYY-MM-DD", "count"?: number (how many payments in all, 2-60) }, "note"?: string, "companyKey"?: string (only when the question names the company) }',
    '{ "op": "move", "id": number, "dueDate"?: "YYYY-MM-DD", "dueWeek"?: { "year": YYYY, "month": 1-12, "week": 1-4 }, "scope"?: "one" | "series" }',
    '{ "op": "amount", "id": number, "amount": number, "scope"?: "one" | "series" }',
    '{ "op": "cancel", "id": number, "scope"?: "one" | "series" }',
  ],
};

/**
 * Run the model's plan: calculations with the user's access, and validation of the
 * proposed change. Errors are returned per calculation (the model can explain them).
 */
// merge (the CEO flow, 2026-12-05): this compute is one task of several — its results are ADDED to the ones already stored, and a
// proposal is kept only when the request has none yet (one change per answer)
export async function compute(id, { calcs = [], ops = null, whatIf = null, rule = null, payments: paymentOps = null, file = null, merge = false }) {
  const { r, access: user } = await requestAccess(id);
  const scope = await scopeOf(user, r);
  const access = scope?.locationIds.length ? { ...user, scopeIds: scope.locationIds } : user;
  if (r.status !== 'THINKING') throw err('CONFLICT', 'request is not open');
  const results = [];
  const list = Array.isArray(calcs) ? calcs : [];
  // a file answer (owner 2026-11-09): every row of the lists goes into a Google Sheet, so the calcs run in export mode
  const wantFile = file && typeof file === 'object' && !Array.isArray(file) ? { kind: 'sheet', title: typeof file.title === 'string' ? file.title.slice(0, 80) : null, show: file.show === true, columns: Array.isArray(file.columns) ? file.columns.filter((c) => typeof c === 'string').slice(0, 60) : null } : null;
  for (const [i, c] of list.entries()) {
    if (i >= MAX_CALCS) {
      results.push({ calc: c?.calc, params: c?.params, error: `not run: at most ${MAX_CALCS} calculations per request` });
      continue;
    }
    const def = CALCS[c?.calc];
    if (def && !mayRun(user, c.calc)) {
      results.push({ calc: c.calc, params: c.params, error: c.calc === 'payments_due' ? 'payments are for the chain admin only' : LEGAL_CALCS.has(c.calc) ? 'the legal area (court cases) is for the chain admin only' : FINANCE_CALCS.has(c.calc) ? 'the books (finance data) are for the chain admin only' : 'not in the accounting area: the accountant may not run it' });
      continue;
    }
    if (!def) {
      results.push({ calc: c?.calc, params: c?.params, error: 'unknown calculation' });
      continue;
    }
    try {
      results.push({ calc: c.calc, params: c.params || {}, result: await def.run(access, wantFile ? { ...(c.params || {}), export: true } : c.params || {}) });
    } catch (e) {
      results.push({ calc: c.calc, params: c.params, error: e.message });
    }
  }
  let proposal = null;
  let proposalError = null;
  try {
    if (rule && typeof rule === 'object') {
      proposal = await checkRule(user, rule, r.context_kind === 'AREA' ? AREAS[r.context_id] : null);
    } else if (Array.isArray(paymentOps) && paymentOps.length) {
      // planned bank transfers: checked here, saved on Apply (payments.applyOps)
      proposal = await payments.checkOps(user, paymentOps, { companyKey: scope?.companyKey ?? null, today: todayLocal(), requestId: id });
    } else if (r.context_kind === 'ORDER_LIST' && Array.isArray(ops) && ops.length) {
      const checked = await repl.checkOps(access, r.context_id, ops);
      proposal = { type: 'ORDER_OPS', listId: r.context_id, ops: checked.map(toOrderOp), preview: checked };
    } else if (r.context_kind === 'STAFFING_PLAN' && Array.isArray(whatIf) && whatIf.length) {
      const diff = await staffing.whatIf(access, r.context_id, whatIf);
      const applicable = diff.changes.map((c) => (c.op === 'add' ? { op: 'add', date: c.date, shiftCode: c.shiftCode, roleCode: c.roleCode, headcount: c.headcount, start: c.start, end: c.end, note: 'what-if' } : c.op === 'set' ? { op: 'set', lineId: c.lineId, headcount: c.headcount, start: c.start, end: c.end } : { op: 'remove', lineId: c.lineId }));
      if (applicable.length) await staffing.checkOps(access, r.context_id, applicable);
      proposal = { type: 'STAFFING_OPS', planId: r.context_id, ops: applicable, preview: diff.changes, whatIf, note: diff.note };
    } else if (r.context_kind === 'STAFFING_PLAN' && Array.isArray(ops) && ops.length) {
      const checked = await staffing.checkOps(access, r.context_id, ops);
      proposal = { type: 'STAFFING_OPS', planId: r.context_id, ops: checked.map(toStaffingOp), preview: checked };
    }
  } catch (e) {
    proposalError = { code: e.code || 'ERROR', message: e.message, details: e.details || null };
  }
  let made = null;
  let fileError = null;
  // a fixed Drive file (cheques_file): its link goes under the answer like a made file; the model does not see the URL
  for (const x of results) {
    if (!x.result?.fixedFile) continue;
    if (!made) made = { ...x.result.fixedFile, show: true };
    delete x.result.fixedFile;
  }
  if (wantFile && !made) {
    try {
      made = { ...(await createSheet({ title: wantFile.title, question: r.question, lang: r.lang, today: todayLocal(), calcs: results.map((x) => ({ calc: x.calc, params: x.params })), columns: wantFile.columns }, results)), show: wantFile.show };
    } catch (e) {
      fileError = { code: e.code || 'ERROR', message: e.message };
    }
  }
  // the file stays with the request (meta_json.file; answer() keeps it) — the chat shows the link under the answer
  const meta = parseJson(r.meta_json) || {};
  const prevResults = merge ? parseJson(r.calcs_json) || [] : [];
  const prevProposal = merge && r.proposal_json ? r.proposal_json : null;
  if (prevProposal && proposal) {
    proposalError = { code: 'ONE_PROPOSAL', message: 'another task of this answer already proposed a change; this one was not kept' };
    proposal = null;
  }
  // the meta is PATCHED, not rewritten: the progress and the user's stop written during the calculation stay (owner 2026-12-26)
  await q(`UPDATE joya_ai_requests SET calcs_json=:c, proposal_json=:p, proposal_status=:s, meta_json = JSON_MERGE_PATCH(COALESCE(meta_json, JSON_OBJECT()), CAST(:m AS JSON)) WHERE id=:id`, {
    c: JSON.stringify([...prevResults, ...results]),
    p: prevProposal ? prevProposal : proposal ? JSON.stringify(proposal) : null,
    s: prevProposal ? r.proposal_status : proposal ? 'PENDING' : null,
    m: JSON.stringify({ ...(made ? { file: made } : {}), ...(fileError ? { fileError } : {}) }),
    id,
  });
  // a result field named pageOnly (the matched pairs of a statement compare, 2026-12-02) stays in calcs_json for its page
  // and is never sent to the model
  return { results: JSON.parse(JSON.stringify(results, (k, v) => (k === 'pageOnly' ? undefined : v))), proposal, proposalError, file: made, fileError };
}

const toOrderOp = (o) => (o.op === 'add' ? { op: 'add', ingredientId: o.ingredientId, name: o.name, qty: o.qty, unit: o.unit, note: o.note } : { op: o.op, lineId: o.lineId, qty: o.qty, note: o.note });
const toStaffingOp = (o) => (o.op === 'add' ? { op: 'add', date: o.date, shiftCode: o.shiftCode, roleCode: o.roleCode, headcount: o.headcount, start: o.start, end: o.end, note: o.note } : { op: o.op, lineId: o.lineId, headcount: o.headcount, start: o.start, end: o.end, note: o.note });

/**
 * The complete file the WRITER asked for (owner 2026-12-26, the Writer's Excel skill: a list that does not fit the chat, or a request
 * for a file / Excel / to share, when the planner made none): the request's calculations run again in export mode (every row),
 * their rows go into a Google Sheet in the owner's Drive folder (services/sheets.js, like a planned file) and the file is kept in
 * meta_json.file — answer() keeps it, the chat shows the link under the answer. → { file } or { fileError }.
 */
export async function fileForAnswer(id, { title = null, columns = null } = {}) {
  const { r, access: user } = await requestAccess(id);
  if (r.status !== 'THINKING') throw err('CONFLICT', 'request is not open');
  const meta = parseJson(r.meta_json) || {};
  if (meta.file) return { file: meta.file };
  const scope = await scopeOf(user, r);
  const access = scope?.locationIds.length ? { ...user, scopeIds: scope.locationIds } : user;
  const seen = new Set();
  const results = [];
  for (const c of parseJson(r.calcs_json) || []) {
    if (!c || !c.calc || c.error || !CALCS[c.calc] || !mayRun(user, c.calc)) continue;
    const k = JSON.stringify([c.calc, c.params ?? {}]);
    if (seen.has(k) || results.length >= MAX_CALCS) continue;
    seen.add(k);
    try {
      results.push({ calc: c.calc, params: c.params || {}, result: await CALCS[c.calc].run(access, { ...(c.params || {}), export: true }) });
    } catch (e) {
      results.push({ calc: c.calc, params: c.params, error: e.message });
    }
  }
  for (const x of results) if (x.result?.fixedFile) delete x.result.fixedFile;
  let made = null;
  let fileError = null;
  try {
    const cols = Array.isArray(columns) ? columns.filter((c) => typeof c === 'string').slice(0, 60) : null;
    made = { ...(await createSheet({ title: typeof title === 'string' ? title.slice(0, 80) : null, question: r.question, lang: r.lang, today: todayLocal(), calcs: results.map((x) => ({ calc: x.calc, params: x.params })), columns: cols?.length ? cols : null }, results)), show: true, by: 'writer' };
  } catch (e) {
    fileError = { code: e.code || 'ERROR', message: e.message };
  }
  await patchMeta(id, { ...(made ? { file: made } : {}), ...(fileError ? { fileError } : {}) });
  return made ? { file: made } : { fileError };
}

export async function answer(id, { answer: text, failed = false, error = null, meta = null }) {
  const r = await one(`SELECT * FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r) throw err('NOT_FOUND', 'not found');
  if (r.status !== 'THINKING') throw err('CONFLICT', 'already answered');
  const kept = parseJson(r.meta_json) || {};
  // the attached file stays with the answered question too (owner 2026-12-02: the chat shows its name under the question;
  // a retry plans with its text again)
  if (kept.scope || kept.file || kept.fileError || kept.attachment || kept.document || kept.direct || kept.retryOf || kept.replyTo) meta = { ...(meta || {}), ...(kept.scope ? { scope: kept.scope } : {}), ...(kept.file ? { file: kept.file } : {}), ...(kept.fileError ? { fileError: kept.fileError } : {}), ...(kept.attachment ? { attachment: kept.attachment } : {}), ...(kept.document && !meta?.document ? { document: kept.document } : {}), ...(kept.direct ? { direct: kept.direct } : {}), ...(kept.retryOf ? { retryOf: kept.retryOf } : {}), ...(kept.replyTo ? { replyTo: kept.replyTo, threadRoot: kept.threadRoot } : {}) };
  await q(`UPDATE joya_ai_requests SET status=:s, answer_text=:a, error=:e, meta_json=:m, answered_at=NOW() WHERE id=:id`, {
    s: failed ? 'FAILED' : 'ANSWERED',
    a: failed ? null : String(text || '').slice(0, 20000),
    e: failed ? String(error || 'failed').slice(0, 2000) : null,
    m: meta ? JSON.stringify(meta) : null,
    id,
  });
}
