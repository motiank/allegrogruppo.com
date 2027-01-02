// Source data, read from the Allegro admin Local Data API (lib/allegro.js) — never stored here.
//
//   locations      /branches, /status a Joya location id IS the Allegro branch id (nothing stored)
//   sales checks   /beecomm/orders/stored   closed orders (status 2); amount = netTotal (it has no tips: serviceAmount is on top)
//   dish sales     /beecomm/items/stored    per business day; amount = totalSales − order and item discounts
//   payments       /beecomm/payments/stored per business day, payment type and card brand (דוח תשלומים)
//   daily totals   /beecomm/daily           Z total, tips, diners per branch per day, since 2024 (bcom_cash)
//   Z reports      /beecomm/z-reports(/stored) live (today, needs the Beecomm key in the admin) or stored
//   orders, live   /beecomm/orders          today's orders, for the per-diner average
//   employees      /employees               Joya's employee id IS Allegro's employeeId
//   clock times    /shifts/raw              Tabit detailed report; an attendance id IS the raw shift id
//   staff per shift /shifts/by-shift        people and clock hours per date × shift × role (from Tabit)
//   work plan      /shifts/plan             the Tabit Shift work plan (סידור עבודה): date × shift × role × employee
//   payroll        /payroll, /payroll/months, /shifts/summary
//   payroll files  /payroll/tlush.xlsx, /payroll/import.xlsx  of a saved month (payslip Excel, Micpal / Shiklulit file)
//   labor cost     /labor/daily(/employees)  the admin's payroll rules and payslips (never computed here)
//   freshness      /status
//   bank           /bank/transactions/stored  per company (its bank accounts), from the uploaded bank files
//
// What Joya keeps is its own: decisions, edits, rules, notes, corrections (keyed by the ids above),
// and the roleAliases config (Allegro role name → Joya role code). Dated data is fetched per branch and
// calendar month, so the 5-minute memory cache serves every question about the same month.
import { get, getFile, postFile, postJson } from '../../lib/allegro.js';
import { getConfig, todayLocal } from '../db.js';
import { addDays } from '../lib/recommend.js';
import log from '../../lib/log.js';
import { effectiveHourlyRate } from '../../../shared/wage.js';

const nextMonth = (m) => addDays(`${m}-01`, 32).slice(0, 7);
const monthEnd = (m) => addDays(`${nextMonth(m)}-01`, -1);
export function monthsBetween(from, to) {
  const out = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = nextMonth(m)) out.push(m);
  return out;
}
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

// ---------------------------------------------------------------- locations

/**
 * The Allegro branches as Joya locations — nothing about them is stored here. A location id IS the
 * Allegro branch id; name and company come from /branches; a location is active when its branch had
 * Beecomm orders in the last 60 days (/status). When Allegro cannot be reached, the last list read
 * since this server started is used (empty before the first read).
 */
let lastLocations = [];
export async function locations() {
  let branches;
  try {
    branches = (await get('/branches')).data || [];
  } catch (e) {
    log.warn(`locations: ${e.message} — using the last list read`);
    return lastLocations;
  }
  let recent = null;
  try {
    const since = addDays(todayLocal(), -60);
    recent = new Set((await status()).branches.filter((s) => s.beecomm?.orders?.lastDate >= since).map((s) => s.branch));
  } catch (e) {
    log.warn(`locations: no /status (${e.message}) — every branch counts as active`);
  }
  lastLocations = branches.map((b) => ({
    id: String(b.id),
    name: b.name,
    company: b.company?.key ? { key: b.company.key, label: b.company.label || b.company.key } : null,
    active: !recent || recent.has(b.id),
    isDemo: !!b.demo,
  }));
  return lastLocations;
}

/** Is this location a demonstration restaurant (served only by the fake API)? */
export async function isDemoLocation(id) {
  return !!(await locations()).find((l) => l.id === String(id))?.isDemo;
}

/** location id → its name, from Allegro (for lists of Joya records). */
export async function locationNames() {
  return new Map((await locations()).map((l) => [l.id, l.name]));
}

// ---------------------------------------------------------------- role names

let aliasCache = { at: 0, map: null };
/** Allegro role name → Joya role code (null = not mapped yet). */
export async function roleAliases() {
  if (!aliasCache.map || Date.now() - aliasCache.at > 30_000) {
    aliasCache = { at: Date.now(), map: new Map(Object.entries(await getConfig('roleAliases', {}))) };
  }
  return aliasCache.map;
}
export function clearAliasCache() {
  aliasCache.map = null;
}
const cleanRole = (s) => (s == null ? null : String(s).trim().replace(/\s+/g, ' ') || null);
export async function roleCodeOf(name) {
  const n = cleanRole(name);
  return n ? (await roleAliases()).get(n) ?? null : null;
}

// ---------------------------------------------------------------- dated data, per branch and month

// the months a few at a time (owner 2026-12-26: a report over several months — a year of one restaurant was 12 calls one after the other)
const MONTHS_AT_ONCE = 4;
async function byMonth(path, branch, from, to, extra = {}) {
  const months = monthsBetween(from, to);
  const out = [];
  for (let i = 0; i < months.length; i += MONTHS_AT_ONCE) {
    const part = await Promise.all(months.slice(i, i + MONTHS_AT_ONCE).map((m) => get(path, { from: `${m}-01`, to: monthEnd(m), branch, ...extra })));
    for (const { data } of part) out.push(...(data || []));
  }
  return out;
}

/** Closed checks of one location, shaped like the old joya_sales_checks rows. */
export async function checks(locationId, from, to) {
  const branch = String(locationId);
  const rows = await byMonth('/beecomm/orders/stored', branch, from, to);
  return rows
    .filter((o) => o.status === 2 && o.businessDate >= from && o.businessDate <= to)
    .map((o) => ({
      location_id: String(locationId),
      external_check_id: o.orderId,
      business_date: o.businessDate,
      opened_at: o.openedAt,
      closed_at: o.closedAt ?? null,
      diners: num(o.diners),
      net_amount: o.netTotal == null ? null : r2(Number(o.netTotal)),
      order_type: o.orderType ?? null,
      // who opened the order in Beecomm (the waiter); empty for Wolt and other outside orders, "API" for online ones
      waiter: o.creator && o.creator !== 'API' ? String(o.creator).trim() : null,
      service: num(o.serviceAmount) ?? 0,
    }));
}

/**
 * Daily totals of one location from the admin's bcom_cash (since 2024): total = the Z total (no tips), service = the
 * tips, diners. { available: false, reason } when the admin has no such endpoint.
 */
export async function dailyIncome(locationId, from, to) {
  try {
    const { data } = await get('/beecomm/daily', { from, to, branch: String(locationId) });
    return {
      available: true,
      rows: (data || []).filter((r) => r.date >= from && r.date <= to).map((r) => ({ date: r.date, total: num(r.total), service: num(r.service), diners: num(r.diners) })),
    };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED') return { available: false, reason: 'Allegro has no /beecomm/daily endpoint' };
    throw e;
  }
}

/**
 * One business day of several locations: the Z report (income, diners, refunds) and the orders (for the income per
 * diner, as Beecomm counts it: the orders with diners ÷ their diners). live: from Beecomm now (today, the open day);
 * else from the stored copy. { available: false, reason } when the live call cannot be made (no Beecomm key in the
 * admin) or nothing is stored.
 */
export async function dayReport(locationIds, date, { live = false } = {}) {
  const branch = locationIds.map(String).join(',');
  try {
    if (live) {
      const [z, o] = await Promise.all([get('/beecomm/z-reports', { from: date, to: date, branch }), get('/beecomm/orders', { from: date, to: date, branch })]);
      return {
        available: true,
        z: (z.data || []).filter((r) => r.branchId !== '900').map((r) => ({ locationId: String(r.branchId), income: num(r.totalIncome), diners: num(r.dinnersCount), refunds: num(r.totalPaymentRefund), tips: num(r.serviceTotal) })),
        orders: (o.data || []).map((x) => ({ locationId: String(x.branchId), status: x.status, total: num(x.netTotal) ?? 0, diners: num(x.dinnersCount) ?? 0 })),
      };
    }
    const [z, o] = await Promise.all([get('/beecomm/z-reports/stored', { from: date, to: date, branch }), get('/beecomm/orders/stored', { from: date, to: date, branch })]);
    return {
      available: true,
      z: (z.data || []).map((r) => ({ locationId: String(r.branch), income: num(r.totalIncome), diners: num(r.diners), refunds: num(r.refunds), tips: num(r.service) })),
      orders: (o.data || []).map((x) => ({ locationId: String(x.branch ?? x.branchId), status: x.status, total: num(x.netTotal) ?? 0, diners: num(x.diners) ?? 0 })),
    };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED' || e.code === 'NOT_LOADED' || (live && /BCOM_BO_|must be set/.test(e.message))) return { available: false, reason: e.message };
    throw e;
  }
}

/** Dish sales per business day (no lines per check exist in Beecomm). */
export async function dishSales(locationId, from, to) {
  const branch = String(locationId);
  const rows = await byMonth('/beecomm/items/stored', branch, from, to, { group: 'day' });
  return rows
    .filter((r) => r.businessDate >= from && r.businessDate <= to)
    .map((r) => ({
      business_date: r.businessDate,
      code: String(r.dishId),
      name: String(r.dishName ?? '').trim() || String(r.dishId),
      qty: Number(r.quantity ?? 0),
      net_amount: r.totalSales == null ? null : r2(Number(r.totalSales) - Number(r.orderDiscountSum ?? 0) - Number(r.discountSum ?? 0)),
      category: r.category1 || r.category0 || null,
      isCombo: !!r.isCombo,
    }));
}

// /shifts/raw of one location and window, rows AND meta.people, kept 20 s (the employees calc and clock_rows of one
// request read the same window twice)
const RAW_CACHE_MS = 20_000;
const rawCache = new Map();
async function rawShiftsRaw(branch, from, to) {
  const key = `${branch}|${from}|${to}`;
  const hit = rawCache.get(key);
  if (hit && Date.now() - hit.at < RAW_CACHE_MS) return hit.value;
  const months = monthsBetween(from, to);
  const value = { rows: [], people: [] };
  for (let i = 0; i < months.length; i += MONTHS_AT_ONCE) {
    const part = await Promise.all(months.slice(i, i + MONTHS_AT_ONCE).map((m) => get('/shifts/raw', { from: `${m}-01`, to: monthEnd(m), branch })));
    for (const { data, meta } of part) {
      value.rows.push(...(data || []));
      value.people.push(...(meta?.people || []));
    }
  }
  rawCache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Raw clock-in/out rows of one location. id = the Allegro raw shift id; employeeId = Allegro's
 * employeeId (null when Allegro could not match the Tabit name safely — it never guesses).
 * department (2027-01-02) = the Tabit app the person punched on: 'kitchen' | 'floor' on a branch with two apps
 * (Raanana), 'kitchen+floor' when in both, null on a branch with one app.
 */
export async function rawShifts(locationId, from, to) {
  const branch = String(locationId);
  let rows;
  try {
    rows = (await rawShiftsRaw(branch, from, to)).rows;
  } catch (e) {
    if (e.code !== 'NOT_LOADED') throw e;
    return []; // the Tabit table does not exist in Allegro yet: no clock rows (data quality says why)
  }
  const out = [];
  for (const r of rows) {
    if (r.date < from || r.date > to) continue;
    out.push({
      id: Number(r.id),
      locationId: String(locationId),
      date: r.date,
      block: r.block ?? 1,
      employeeId: r.employeeId ?? null,
      employeeName: r.employeeName ?? null,
      externalId: r.employeeId != null ? String(r.employeeId) : `name:${r.employeeName}`,
      clockIn: r.clockIn ?? null,
      clockOut: r.clockOut ?? null,
      roleName: cleanRole(r.role),
      roleCode: await roleCodeOf(r.role),
      app: r.app ?? null,
      department: r.department ?? null,
      loadedAt: r.loadedAt ?? null,
    });
  }
  return out;
}

/**
 * Tabit's OWN view of the people who punched in one location and window (/shifts/raw meta.people, the months added):
 * Map employeeName → { name, employeeId, department, tabitHours (the report's month total — a day punched twice is
 * counted TWICE by Tabit, a day with exits only as 0), split, issues: { overlap, noEntry, noExit }, overlapDates,
 * noEntryDates, noExitDates }. Owner 2027-01-02: the chat's 108.19 h against Tabit's 131.20 h for the same person —
 * the answer must show both and say where the difference comes from.
 */
export async function clockPeople(locationId, from, to) {
  let people;
  try {
    people = (await rawShiftsRaw(String(locationId), from, to)).people;
  } catch (e) {
    if (e.code !== 'NOT_LOADED') throw e;
    return new Map();
  }
  const out = new Map();
  for (const p of people) {
    const cur = out.get(p.name) || { name: p.name, employeeId: p.employeeId != null ? String(p.employeeId) : null, department: null, tabitHours: null, split: {}, issues: { overlap: 0, noEntry: 0, noExit: 0 }, overlapDates: [], noEntryDates: [], noExitDates: [] };
    const deps = new Set([...(cur.department ? cur.department.split('+') : []), ...(p.department ? p.department.split('+') : [])]);
    cur.department = deps.size ? [...deps].sort().join('+') : null;
    if (p.hours != null) cur.tabitHours = Math.round(((cur.tabitHours || 0) + p.hours) * 100) / 100;
    for (const [k, v] of Object.entries(p.split || {})) cur.split[k] = Math.round(((cur.split[k] || 0) + v) * 100) / 100;
    for (const k of ['overlap', 'noEntry', 'noExit']) cur.issues[k] += p.issues?.[k] || 0;
    for (const k of ['overlapDates', 'noEntryDates', 'noExitDates']) cur[k] = [...new Set([...cur[k], ...(p[k] || [])])].sort();
    out.set(p.name, cur);
  }
  return out;
}

/**
 * The Tabit Shift work plan (סידור עבודה) of one location: one row per slot; an open slot has no employee.
 * employeeId is linked by Allegro the same way as the clock rows. { available: false, reason } when Allegro has no plan
 * table or no such endpoint yet.
 */
export async function workPlan(locationId, from, to) {
  const branch = String(locationId);
  try {
    const rows = await byMonth('/shifts/plan', branch, from, to);
    return {
      available: true,
      rows: rows
        .filter((r) => r.date >= from && r.date <= to)
        .map((r) => ({
          date: r.date,
          weekStart: r.weekStart,
          published: !!r.published,
          shift: r.shift ?? null,
          roleName: cleanRole(r.role),
          employeeId: r.employeeId ?? null,
          employeeName: r.employeeName ?? null,
          plannedStart: r.plannedStart ?? null,
          plannedEnd: r.plannedEnd ?? null,
        })),
    };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED') return { available: false, reason: 'Allegro has no /shifts/plan endpoint yet' };
    if (e.code === 'NOT_LOADED') return { available: false, reason: 'no Tabit work plan is loaded in Allegro' };
    throw e;
  }
}

/**
 * People and clock hours per date × shift × role (Allegro /shifts/by-shift, computed there from the Tabit
 * clock times). { available: false, reason } when Allegro has no clock rows table or no such endpoint yet.
 */
export async function shiftStaff(locationId, from, to, { split = '17:00', minHours = 1 } = {}) {
  const branch = String(locationId);
  try {
    const rows = await byMonth('/shifts/by-shift', branch, from, to, { split, minHours });
    return {
      available: true,
      rows: rows.filter((r) => r.date >= from && r.date <= to).map((r) => ({ date: r.date, shift: r.shift, role: cleanRole(r.role), people: Number(r.people) || 0, hours: Number(r.hours) || 0 })),
    };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED') return { available: false, reason: 'Allegro has no /shifts/by-shift endpoint yet' };
    if (e.code === 'NOT_LOADED') return { available: false, reason: 'no Tabit clock times are loaded in Allegro' };
    throw e;
  }
}

/**
 * The Beecomm payments report per business day (דוח תשלומים): one row per payment type (cardBrand null)
 * and per card brand inside it. { available: false, reason } when Allegro does not have it yet.
 */
export async function payments(locationId, from, to) {
  const branch = String(locationId);
  try {
    const rows = await byMonth('/beecomm/payments/stored', branch, from, to, { group: 'day' });
    return {
      available: true,
      rows: rows
        .filter((r) => r.businessDate >= from && r.businessDate <= to)
        .map((r) => ({
          date: r.businessDate,
          type: Number(r.paymentType),
          typeName: r.paymentTypeName ?? String(r.paymentType),
          brand: r.cardBrand ?? null,
          inZ: r.inZ !== false,
          charges: num(r.totalCharges) ?? 0,
          refunded: num(r.totalRefunded) ?? 0,
          transactions: num(r.transactions) ?? 0,
          refundTransactions: num(r.refundTransactions) ?? 0,
          service: num(r.service) ?? 0,
        })),
    };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED') return { available: false, reason: 'Allegro has no /beecomm/payments/stored endpoint yet' };
    if (e.code === 'NOT_LOADED') return { available: false, reason: 'the Beecomm payments report is not loaded in Allegro yet' };
    throw e;
  }
}

/**
 * Bank transactions of one company (its accounts in Allegro's restaurants.json). group: 'day' (money in/out and the
 * closing balance per date), 'details' (summed per action + details) or 'none' (the rows). q / side filter.
 * { available: false, reason } when Allegro does not have them.
 */
export async function bank(companyKey, from, to, { group = 'none', q = null, side = null } = {}) {
  try {
    const { data, meta } = await get('/bank/transactions/stored', { company: companyKey, from, to, group, ...(q ? { q } : {}), ...(side ? { side } : {}) });
    const rows = (data || []).map((r) => ({ ...r, credit: num(r.credit), debit: num(r.debit), ...(r.balance !== undefined ? { balance: num(r.balance) } : {}), ...(r.closingBalance !== undefined ? { closingBalance: num(r.closingBalance) } : {}) }));
    return { available: true, accounts: Array.isArray(meta?.accounts) ? meta.accounts : [], rows };
  } catch (e) {
    if (e.code === 'NOT_SUPPORTED') return { available: false, reason: 'Allegro has no /bank/transactions/stored endpoint yet' };
    if (e.code === 'NOT_LOADED') return { available: false, reason: 'no bank file was uploaded in Allegro yet' };
    throw e;
  }
}

/** The bank accounts Allegro has, with how far each is loaded (/status meta.bank). */
export async function bankStatus() {
  const { meta } = await get('/status');
  return meta?.bank || [];
}

// ---------------------------------------------------------------- employees and payroll

const MIN_HOURLY_WAGE = Number(process.env.MIN_HOURLY_WAGE) || 35.4;
// role entry first, then the employee level, then the legacy hourly_wage (-1 = minimum); null = a global (monthly) wage
function rateOf(e, role = null) {
  const opts = { minHourlyWage: MIN_HOURLY_WAGE };
  const r = role && role.new_wage_type ? effectiveHourlyRate(role, opts) : null;
  if (r != null) return r;
  const emp = e.wageType ? effectiveHourlyRate({ new_wage_type: e.wageType, wage: e.wage }, opts) : null;
  if (emp != null) return emp;
  if (e.hourlyWage == null || e.hourlyWage === '') return null;
  return Number(e.hourlyWage) === -1 ? MIN_HOURLY_WAGE : Number(e.hourlyWage);
}

// the amount as set; none for a minimum-wage type or the -1 "minimum" sentinel (then hourlyRate = the minimum)
const wageOf = (type, w) => (w == null || w === '' || Number(w) === -1 || String(type || '').startsWith('hourly_min_') ? null : Number(w));

/** Every employee of the given locations (active and not), without national ids or phones. */
export async function employees(locationIds) {
  const { data } = await get('/employees', { active: 'all' });
  const want = new Set(locationIds.map(String));
  const out = [];
  for (const e of data || []) {
    if (e.duplicateOf) continue;
    const loc = String(e.branch);
    if (!want.has(loc)) continue;
    const roleNames = (e.roles || []).map((x) => cleanRole(x.role)).filter(Boolean);
    const hourly = String(e.wageType || '').startsWith('hourly') && Number(e.wage) > 0 ? Number(e.wage) : null;
    out.push({
      id: e.employeeId,
      name: e.name,
      locationId: loc,
      roleNames,
      roleCode: roleNames.length ? await roleCodeOf(roleNames[0]) : null,
      wageType: e.wageType ?? null,
      hourlyWage: hourly,
      // the raw wage (an hourly rate, or a monthly amount for global_*) and the rate per role, as the admin
      // Shifts page resolves it (role wage, else employee wage; hourly_min_* = the minimum wage)
      wage: wageOf(e.wageType, e.wage),
      hourlyRate: rateOf(e),
      roles: (e.roles || [])
        .filter((x) => cleanRole(x.role))
        .map((x) => ({ role: cleanRole(x.role), wageType: x.new_wage_type ?? null, wage: wageOf(x.new_wage_type, x.wage), hourlyRate: rateOf(e, x) })),
      contractor: !!e.contractor,
      active: !!e.active,
      // has an employee number in the payroll software (Micpal / Shiklulit) = form 101 is in; the number too (owner 2026-12-02)
      hasPayrollNumber: e.employeeNumber != null && String(e.employeeNumber).trim() !== '',
      payrollNumber: e.employeeNumber != null && String(e.employeeNumber).trim() !== '' ? String(e.employeeNumber).trim() : null,
    });
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name)));
}

/**
 * The payroll-software employee numbers (מס' עובד במיכפל / בשקלולית) crossed with the employees — Allegro
 * GET /employees/payroll-numbers (owner 2026-12-02): q = a name in any spelling or a number; company = "096" / "60" or a
 * company key; branch = location ids; linked = "1" (number and employee) / "0" (one side only) / "all". Returns the
 * API's { data: rows, meta } as is: rows { employeeNumber, firstName, lastName, name, company { code, label, software },
 * employee { employeeId, name, branch, active, contractor } | null, linkedBy 'id' | 'name' | null, fit?, sameNameCount? }.
 */
export async function payrollNumbers({ q, company, locationIds, linked, limit } = {}) {
  const params = {};
  if (q) params.q = String(q).trim();
  if (company) params.company = String(company).trim();
  if (locationIds?.length) params.branch = locationIds.map(String).join(',');
  if (linked) params.linked = String(linked);
  if (limit) params.limit = String(limit);
  const r = await get('/employees/payroll-numbers', params);
  return { data: r.data || [], meta: r.meta || {} };
}

/** employeeId → name, for the given locations. */
export async function employeeNames(locationIds) {
  return new Map((await employees(locationIds)).map((e) => [e.id, e.name]));
}

/** The saved payroll month of one location (one row per employee, with the payslip input `tlush`). */
export async function payroll(locationId, period) {
  const branch = String(locationId);
  return (await get('/payroll', { month: period, branch })).data || [];
}

/** The saved payroll months of one location, newest first: [{ month, employees, withTlush, updatedAt }]. */
export async function payrollMonths(locationId) {
  return (await get('/payroll/months', { branch: String(locationId) })).data || [];
}

/** A saved month's file: kind 'tlush' = the payslip Excel, 'import' = the Micpal / Shiklulit import file. */
export function payrollFile(locationId, month, kind) {
  return getFile(`/payroll/${kind}.xlsx`, { branch: String(locationId), month });
}

/**
 * The Shifts page's process for a month, run by the admin WITHOUT saving (owner 2026-12-05: "update from Tabit, create the payroll
 * data and export it", with the shift issues): refresh = read the month from Tabit Shift again first (admin only). → the Local
 * API's summary: employees, totals, issues { shifts, exceptions, hourCaps, unexportable, newEmployees, notInTabit }.
 */
export async function payrollBuild(locationId, month, { refresh = false, headers = {} } = {}) {
  return (await postJson('/payroll/build', { params: { branch: String(locationId), month, ...(refresh ? { refresh: 1 } : {}) }, headers })).data;
}

/** The files of a built month (from the stored Tabit reports, no refresh): kind 'tlush' | 'import'. */
export function payrollBuildFile(locationId, month, kind) {
  return getFile('/payroll/build.xlsx', { branch: String(locationId), month, kind });
}

/** Monthly hours per employee after the payroll rules (breaks, overtime buckets). */
export async function shiftsSummary(locationId, period) {
  const branch = String(locationId);
  return (await get('/shifts/summary', { month: period, branch })).data || [];
}

/**
 * The labor cost of one location over a period, as the Allegro admin computes it (/labor/daily): the payroll rules
 * (hours after breaks in 100/125/150%, the role's wage, tip + completion for tip roles, monthly salaries) and the
 * payslip (tlush). A month whose payroll is not saved yet is built by the admin from the Tabit reports like a new
 * payroll. { data: days, meta: { totals, payrollMonths } }.
 */
export async function laborDaily(locationId, from, to) {
  const { data, meta } = await get('/labor/daily', { from, to, branch: String(locationId) });
  return { days: data || [], meta: meta || {} };
}

/** The same per employee per worked day (who is in a day's cost, and whose hours have no wage). */
export async function laborDailyEmployees(locationId, from, to) {
  return (await get('/labor/daily/employees', { from, to, branch: String(locationId) })).data || [];
}

// ---------------------------------------------------------------- freshness

/** /status: what Allegro has loaded per branch, and which of its sources exist at all. */
export async function status() {
  const { data, meta } = await get('/status');
  return { branches: data || [], sources: meta?.sources || {} };
}

/**
 * How fresh every data source is (the admin's dataFreshness.js, GET /system/freshness): { today, generatedAt, notes,
 * groups: [{ key, label, labelEn, items: [{ key, label, labelEn, lastDate, lastUpdate, count, detail, expectedDays, ageDays, state }] }] }.
 * state: ok | late | stale | missing | fixed | error. Never cached: the page is about now.
 */
export async function systemFreshness() {
  const { data, meta } = await get('/system/freshness');
  return { today: meta?.today ?? null, generatedAt: meta?.generatedAt ?? null, notes: meta?.notes || [], groups: data || [] };
}


// ---------------------------------------------------------------- finance (the Hashavshevet books)

// The admin's Finance API (../finance_api_readme.md): the Hashavshevet copy `allegro_finance`, read only, with
// data warnings on every answer. Nothing is kept here. company = the finance company code (allegro_finance
// companies.code, e.g. 'pastalina'), not the Allegro company key; financeCompanies() links the two.
const FINANCE_MISSING = {
  NOT_SUPPORTED: 'the Allegro admin has no Finance API yet (finance_api_readme.md)',
  NOT_LOADED: 'the finance database (allegro_finance) is not loaded in Allegro yet',
};

/**
 * GET /finance/<path> → { available: true, data, meta } (meta holds sync and warnings), or { available: false, reason }
 * when the admin has no Finance API, the finance database cannot be reached, or the company / account is unknown
 * (reason = the admin's message). Other errors are thrown.
 */
export async function finance(path, params = {}) {
  try {
    const { data, meta } = await get(`/finance${path}`, params);
    return { available: true, data, meta: meta || {} };
  } catch (e) {
    if (FINANCE_MISSING[e.code]) return { available: false, reason: FINANCE_MISSING[e.code] };
    if (/finance_db_unavailable|allegro_finance can't be reached/.test(e.message)) return { available: false, reason: "the finance database (allegro_finance) can't be reached right now" };
    if (/ 503 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, '') };
    if (/ 404 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, '') };
    if (/ 400 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, ''), badRequest: true };
    throw e;
  }
}

/**
 * The companies in the finance database, linked to the Allegro company key (restaurants.json): [{ code, name,
 * allegroKey, years }]. [] when there is no Finance API or nothing is loaded.
 */
export async function financeCompanies() {
  const r = await finance('/companies');
  if (!r.available) return { available: false, reason: r.reason, companies: [] };
  return { available: true, companies: (r.data || []).map((c) => ({ code: c.code, name: c.name, allegroKey: c.allegroKey ?? null, allegroLabel: c.allegroLabel ?? null, years: c.years || [] })) };
}

/** The bank accounts the detailed bank reconciliation report can run on: [{ code, name, banks: [{ key, name, from, dataUpTo, lines }] }]. */
export async function financeBankAccounts() {
  const r = await finance('/bank/report/accounts');
  if (!r.available) return { available: false, reason: r.reason, companies: [], today: null };
  return { available: true, companies: (r.data || []).filter((c) => c.banks?.length), today: r.meta?.today ?? null };
}

/** The detailed bank reconciliation report (admin bankRecon.js) as JSON: { available, data: report } or { available: false, reason }. */
export async function financeBankReport(params) {
  return finance('/bank/report', params);
}

/** The kinds and the parties (suppliers / payees / counter accounts) of a report, for the page's filter pickers. */
export async function financeBankReportFacets(params) {
  return finance('/bank/report/facets', params);
}

/** The same report as a file: format html (the Hebrew page) or xlsx → { buffer, fileName, headers }. Never cached. */
export async function financeBankReportFile(params, format) {
  return getFile('/finance/bank/report', { ...params, format });
}

/** The report page's exports (selection mode): the chosen rows as Excel, or the Hashavshevet import file of section 3ג. */
export async function financeBankReportExport(body) {
  return postFile('/finance/bank/report/export', body);
}

/** The "bank moves missing from our books" tool (owner 2026-12-25; admin bankMissing.js): the open bank lines with their candidate book lines. */
export async function financeBankMissing(params) {
  return finance('/bank/missing', params);
}

/** The Hashavshevet import file of the chosen missing bank lines → { buffer, fileName, headers }. */
export async function financeBankMissingExport(body) {
  return postFile('/finance/bank/missing/export', body);
}

/** The scanned cheque of the Drive archive (the report's 📷 links; admin chequeArchive.js) → { buffer, headers }. */
export async function financeChequeImage(id) {
  return getFile(`/finance/cheques/image/${encodeURIComponent(String(id || ''))}`);
}

/** An invoice file of the invoice agent's Drive archive (admin invoiceDrive.js readInvoiceFile; only ids in an index) → { buffer, fileName, headers }. */
export async function financeInvoiceFile(id, download = false) {
  return getFile(`/finance/invoices/drive/file/${encodeURIComponent(String(id || ''))}`, download ? { download: 1 } : {});
}

// ---------------------------------------------------------------- legal (the owners' court cases)

// The admin's Legal API (../legal_api_readme.md): the court cases archive in Google Drive (papers from נט המשפט, a
// catalog with a short story of every case and a description of every paper), read only. Nothing is kept here.
/**
 * GET /legal/<path> → { available: true, data, meta }, or { available: false, reason } when the admin has no Legal
 * API, the archive cannot be read, or the case / paper is unknown (reason = the admin's message). Other errors are thrown.
 */
export async function legal(path, params = {}) {
  try {
    const { data, meta } = await get(`/legal${path}`, params);
    return { available: true, data, meta: meta || {} };
  } catch (e) {
    if (/ 404 no endpoint/.test(e.message)) return { available: false, reason: 'the Allegro admin has no Legal API yet (legal_api_readme.md)' };
    if (/ 404 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, ''), notFound: true };
    if (/ 503 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, '') };
    if (/ 400 /.test(e.message)) return { available: false, reason: e.message.replace(/^Allegro API: \d+ /, ''), badRequest: true };
    throw e;
  }
}

/** A court paper (PDF) of the legal archive by its Drive id → { buffer, fileName, headers }. Never cached. */
export async function legalFile(id, download = false) {
  return getFile(`/legal/files/${encodeURIComponent(String(id || ''))}`, download ? { download: 1 } : {});
}
