import express from "express";
import multer from "multer";
import { createRequire } from "module";
import { executeSql, getDbPool } from "../sources/dbpool.js";
import MicpImportXL from "./MicpImportXL.js";
import ShikImportXL, {
  writeShikRowsXlsx,
  mergeShikRows,
  detectShikRateConflicts,
} from "./ShikImportXL.js";
import { buildTlush, tlushToShikRows, tlushToMicRows } from "./tlush.js";
import { realCompletionFromReports } from "./realCompletion.js";
import { computeBreaks } from "../../../shared/payrollBreaks.js";
import { tabitFinal, addTabitFinal, reconcileHours, reconcileSummary } from "../../../shared/hoursReconcile.js";
import { reportPeople } from "../uploads/tabitShift.js";
import { fetchTabitShift } from "./files.js";
import {
  normalizeRoleWage,
  normalizeRoles,
  isValidWageType,
  effectiveHourlyRate,
  EMPLOYMENT_HOUR_CAPPED,
  capPayrollHours,
} from "../../../shared/wage.js";

const require = createRequire(import.meta.url);

// Flat worth (NIS) of a single served meal — one meal per break-day. Exported
// as שווי ארוחות (Micpal column / Shiklulit recordType 2 cc 21 rate).
const MEAL_WORTH = 15;

// Placeholder payroll-software number (the "דמה" dummy in payroll_soft_ix, used
// for pool identities with an all-zeros ID). Employees mapped to it are never
// exported and never shown.
const DUMMY_EMP_NUMBER = "9999";
const isDummyKeyName = (k) => k != null && String(k).trim() === DUMMY_EMP_NUMBER;

// Normalize a money value to a DECIMAL-safe string (avoid JS Number float
// drift on the way to MySQL DECIMAL columns). Returns null when not a number.
const toDecimalString = (v) => {
  if (v === "" || v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return s;
};

// Serialize a roles array to the compound JSON stored in employees.roles:
// [{ role, new_wage_type, wage }]. Accepts the legacy bare-number format on
// input (normalizeRoleWage upgrades it) so a save migrates the row in place.
// employees.contractor holds the employment type (the Employees page dropdown):
// 0 = שכיר, 1 = קבלן (contractor, not exported), 2 = מוגבל שעות (the export
// caps the monthly hours, see HOUR_CAPS in shared/wage.js).
const EMPLOYMENT = { SALARIED: 0, CONTRACTOR: 1, HOUR_CAPPED: EMPLOYMENT_HOUR_CAPPED };
const isContractorRow = (r) => Number(r && r.contractor) === EMPLOYMENT.CONTRACTOR;
// The value to store: `employment` when sent, else the old contractor flag.
const employmentOf = (emp) => {
  const v = emp && emp.employment;
  const n = v == null || v === "" ? NaN : Number(v);
  if (Object.values(EMPLOYMENT).includes(n)) return n;
  return emp && emp.contractor ? EMPLOYMENT.CONTRACTOR : EMPLOYMENT.SALARIED;
};

const serializeRoles = (roles) =>
  JSON.stringify(
    (Array.isArray(roles) ? roles : [])
      .filter((r) => r && r.role)
      .map((r) => {
        const n = normalizeRoleWage(r);
        return {
          role: String(n.role).trim(),
          new_wage_type: isValidWageType(n.new_wage_type)
            ? n.new_wage_type
            : null,
          wage: toDecimalString(n.wage),
        };
      }),
  );
const {
  extractEmployees,
  extractEmployeesFromTabitReports,
} = require("../../../payroll-summary/payroll_summary.js");
const ExcelJS = require("exceljs");
const RESTAURANTS = require("../../../shared/restaurants.json");

const RESTAURANT_GROUPS = RESTAURANTS.restaurants || [];

// Find the mic_company code for a given branch id. Returns "" if not mapped.
const micCompanyForBranch = (branchId) => {
  for (const g of RESTAURANT_GROUPS) {
    if (!g.mic_company) continue;
    if ((g.branches || []).some((b) => b.id === branchId)) return g.mic_company;
  }
  return "";
};

// Find the companyId for a given branch id. The shift-employee roster is keyed
// at the company level (one roster shared across all of a company's branches),
// so callers pass a selected branch and we derive its company. Returns "" if
// the branch isn't found.
const companyIdForBranch = (branchId) => {
  for (const g of RESTAURANT_GROUPS) {
    if ((g.branches || []).some((b) => b.id === branchId))
      return g.companyId || "";
  }
  return "";
};

// Global working days for a YYYY-MM. Returns null if not configured.
const workingDaysFor = (month) => {
  const v = RESTAURANTS.working_days?.[month];
  return Number.isFinite(Number(v)) ? Number(v) : null;
};

// Global working hours for a YYYY-MM. Returns null if not configured.
const workingHoursFor = (month) => {
  const v = RESTAURANTS.working_hours?.[month];
  return Number.isFinite(Number(v)) ? Number(v) : null;
};

// payroll_soft (e.g. "mic" / "shik") for a given branch id. Returns null if
// the group has no payroll_soft set or the branch isn't found.
const payrollSoftForBranch = (branchId) => {
  for (const g of RESTAURANT_GROUPS) {
    if ((g.branches || []).some((b) => b.id === branchId))
      return g.payroll_soft || null;
  }
  return null;
};

// Build the per-employee row shape consumed by both MicpImportXL and
// ShikImportXL. Pulled out of /export-micpal so the two exporters share the
// same calculated fields (hourlyWage, hours buckets, bonus, travel, …) and
// only differ on output format.
//
// ctx: { empByName, micpalByIdNmbr, stdDays, stdHours, minHourlyWage }.
export const buildExportRow = (emp, ctx) => {
  const empByName = ctx.empByName || new Map();
  const micpalByIdNmbr = ctx.micpalByIdNmbr || new Map();
  const stdDays = ctx.stdDays;
  const stdHours = ctx.stdHours;
  const MIN_HOURLY_WAGE = Number(ctx.minHourlyWage) || 35.4;

  const name = (emp.name || "").trim();
  const dbEmp = empByName.get(name) || {};
  // מוגבל שעות: paid (and so exported) for at most the monthly hour caps; the
  // saved payroll_data keeps every hour worked.
  const payroll =
    Number(dbEmp.contractor) === EMPLOYMENT_HOUR_CAPPED
      ? capPayrollHours(emp.payroll_data || {})
      : emp.payroll_data || {};
  const idNmbr = dbEmp.ID_nmbr
    ? String(dbEmp.ID_nmbr).trim()
    : emp.ID_nmbr
      ? String(emp.ID_nmbr).trim()
      : "";
  const newWageType = dbEmp.new_wage_type || null;
  const rolesByName = dbEmp.rolesByName || {};

  // Tips and completion (השלמה) are intentionally NOT exported in either
  // format, so they are not accumulated here.
  let h100 = 0,
    h125 = 0,
    h150 = 0,
    shabbat = 0,
    holiday = 0;
  for (const [, payload] of Object.entries(payroll)) {
    const hours = (payload && payload.hours) || [];
    h100 += Number(hours[0] || 0);
    h125 += Number(hours[1] || 0);
    h150 += Number(hours[2] || 0);
    shabbat += Number(hours[3] || 0);
    holiday += Number(hours[4] || 0);
  }
  const rawWageVal = dbEmp.wage != null ? Number(dbEmp.wage) : null;
  // -1 is the "minimum wage" sentinel — resolve it to the national minimum.
  const wageVal = rawWageVal === -1 ? MIN_HOURLY_WAGE : rawWageVal;

  // Micpal's row has room for exactly ONE rate, but a role's own wage type
  // should still win over the employee-level default (matches per-role
  // resolution in roleBreakdown/Shiklulit and resolveHourlyWage in
  // Shifts.js). Unambiguous only when a single role carries all the hours —
  // with 2+ differently-rated roles this still falls back to the employee
  // default; genuinely mixed-rate employees are a known limitation, not
  // solved here.
  let effectiveWageType = newWageType;
  let effectiveWageVal = wageVal;
  const rolesWithHours = Object.entries(payroll).filter(([, payload]) => {
    const hrs = (payload && payload.hours) || [];
    return hrs.some((h) => Number(h) > 0);
  });
  if (rolesWithHours.length === 1) {
    const roleEntry = rolesByName[rolesWithHours[0][0]];
    if (roleEntry && roleEntry.new_wage_type) {
      effectiveWageType = roleEntry.new_wage_type;
      const rv = roleEntry.wage != null ? Number(roleEntry.wage) : null;
      effectiveWageVal = rv === -1 ? MIN_HOURLY_WAGE : rv;
    }
  }

  let hourlyWage = null;
  // hourly_* (gross AND net) is paid at the wage rate. net-ness is conveyed
  // only by the net flag (below) — there is NO reduced rate. hourly_min_* is
  // paid at the national minimum, with the gap topped up via a bonus.
  if (effectiveWageType && effectiveWageType.startsWith("hourly_min_")) {
    hourlyWage = MIN_HOURLY_WAGE;
  } else if (effectiveWageType && effectiveWageType.startsWith("hourly_")) {
    hourlyWage = effectiveWageVal;
  }
  // Bonus (top-up above national minimum) — computed ONLY from hours worked
  // in roles whose own wage type is hourly_min_* (role-level type, falling
  // back to the employee-level type when the role has none of its own).
  // Each such role's own configured wage (falling back to the employee-level
  // wage when the role has none) sets its top-up rate, so hours worked in a
  // differently-paid role never factor into the bonus.
  let bonus = "";
  {
    let bonusTotal = 0;
    let any = false;
    for (const [role, payload] of Object.entries(payroll)) {
      const roleEntry = rolesByName[role];
      const roleType = (roleEntry && roleEntry.new_wage_type) || newWageType;
      if (!roleType || !roleType.startsWith("hourly_min_")) continue;
      const roleWageRaw =
        roleEntry && roleEntry.wage != null ? Number(roleEntry.wage) : null;
      const roleWage =
        roleWageRaw === -1
          ? MIN_HOURLY_WAGE
          : roleWageRaw != null
            ? roleWageRaw
            : wageVal;
      if (roleWage == null || roleWage <= 0) continue;
      const hrs = (payload && payload.hours) || [];
      const rh100 = Number(hrs[0] || 0);
      const rh125 = Number(hrs[1] || 0);
      const rh150 = Number(hrs[2] || 0);
      const hoursFactor = rh100 + rh125 * 1.25 + rh150 * 1.5;
      bonusTotal += (roleWage - MIN_HOURLY_WAGE) * hoursFactor;
      any = true;
    }
    if (any) bonus = bonusTotal;
  }
  const netFlag = effectiveWageType && effectiveWageType.endsWith("_net") ? "נ" : "";
  const isGlobal = !!newWageType && newWageType.startsWith("global_");
  const amount = isGlobal && wageVal != null ? wageVal : "";

  // Actual attendance for the Shiklulit recordType=4 employment-data rows.
  // Kept separate from the paid 100/125/150 bands above ("actual" ≠ "paid"):
  //   • actualWorkDays  = number of distinct worked dates (work_dates).
  //   • actualWorkHours = total clocked hours (daily_hours, derived from
  //     entry/exit times), which already excludes absence-only rows since
  //     those carry no punches. Rounded to 2 decimals like the other exported
  //     numeric values.
  // null (not 0) signals "source absent → cannot calculate" so the exporter
  // can raise a clear validation error instead of emitting a bogus 0.
  const workDates = Array.isArray(emp.work_dates) ? emp.work_dates : null;
  const dailyHours =
    emp.daily_hours && typeof emp.daily_hours === "object"
      ? emp.daily_hours
      : null;
  const actualWorkDays =
    workDates != null
      ? workDates.length
      : dailyHours != null
        ? Object.keys(dailyHours).length
        : null;
  const actualWorkHours =
    dailyHours != null
      ? Math.round(
          Object.values(dailyHours).reduce((s, v) => s + (Number(v) || 0), 0) *
            100,
        ) / 100
      : null;

  const dailyTravel =
    dbEmp.travel != null
      ? Number(dbEmp.travel)
      : emp.travel != null && emp.travel !== ""
        ? Number(emp.travel)
        : null;
  const maxTravel =
    dbEmp.maxTravel != null
      ? Number(dbEmp.maxTravel)
      : emp.maxTravel != null && emp.maxTravel !== ""
        ? Number(emp.maxTravel)
        : null;
  const workdays = emp.workdays != null ? Number(emp.workdays) : 0;
  let travelAmount = "";
  if (maxTravel != null) {
    if (dailyTravel == null || dailyTravel * workdays > maxTravel) {
      travelAmount = maxTravel;
    } else {
      travelAmount = dailyTravel * workdays;
    }
  } else if (dailyTravel != null) {
    travelAmount = dailyTravel * workdays;
  }

  // Per-role base/OT breakdown for the Shiklulit exporter. Each role carries its
  // OWN effective hourly rate (falling back to the employee default when the role
  // has no wage) plus its hours from payroll_data. The exporter maps each to the
  // right base component code: 1 (rate == employee default), 31 (other rate),
  // 33 (role "מתלמד"). The Micpal exporter ignores this field.
  const roleBreakdown = [];
  if (!isGlobal) {
    for (const [role, payload] of Object.entries(payroll)) {
      const hrs = (payload && payload.hours) || [];
      const rh100 = Number(hrs[0] || 0);
      const rh125 = Number(hrs[1] || 0);
      const rh150 = Number(hrs[2] || 0);
      if (rh100 === 0 && rh125 === 0 && rh150 === 0) continue;
      let rate = effectiveHourlyRate(rolesByName[role], {
        minHourlyWage: MIN_HOURLY_WAGE,
      });
      if (rate == null) rate = hourlyWage; // fall back to employee default
      // Only a role whose resolved wage type is exactly "hourly_net" counts
      // as net for row-splitting purposes — hourly_min_net does NOT (matches
      // NET_WAGE_KINDS/componentNetGross in tlush.js: a national-minimum
      // role with a bonus top-up is still gross). Everything else (travel,
      // bonus, meals, מפרעה) is always gross regardless of wage type.
      const roleType =
        (rolesByName[role] && rolesByName[role].new_wage_type) || newWageType;
      roleBreakdown.push({
        role,
        rate: rate ?? null,
        h100: rh100,
        h125: rh125,
        h150: rh150,
        isNet: roleType === "hourly_net",
        isHourlyMin: !!roleType && roleType.startsWith("hourly_min_"),
      });
    }
  }

  // מפרעה מטיפים (prepayment from tips): the manually-entered advance, exported
  // to Shiklulit as recordType 3 / componentCode 21 (see buildShikRowsForEmployee).
  // Empty → 0. The old auto-computed hourly_min advance is not used.
  const inAdvance = Number(emp.in_advance) || 0;

  // שווי ארוחות (meal worth): one meal is served per break-day, and each
  // break-day contributes exactly 0.5h of break — so meals = breaks / 0.5. Each
  // meal is worth a flat MEAL_WORTH. `breaks` (total break hours) is supplied by
  // the caller (computed from the daily breakdown).
  const breaks = Number(emp.breaks) || 0;
  const meals = Math.round(breaks / 0.5);

  // Gross pay from hourly-min (tip-based) roles specifically, at their REAL
  // effective rate — the national-minimum base pay from roleBreakdown (rate
  // is already MIN_HOURLY_WAGE for these roles) plus the bonus top-up above
  // it computed earlier. When EVERY role is hourly-min (the employee's whole
  // wage is tip-based), travel and meals are folded in too — for such an
  // employee there's no other pay to separate this figure from, so it may as
  // well show their full gross. Shown in the תלוש view next to the
  // employee's total gross so the office can see how much of it is
  // tip-supplemented.
  const allRolesHourlyMin =
    roleBreakdown.length > 0 && roleBreakdown.every((rb) => rb.isHourlyMin);
  const hourlyMinGross =
    roleBreakdown.reduce((s, rb) => {
      if (!rb.isHourlyMin) return s;
      return s + (rb.h100 + rb.h125 * 1.25 + rb.h150 * 1.5) * (rb.rate || 0);
    }, 0) +
    (Number(bonus) || 0) +
    (allRolesHourlyMin
      ? (Number(travelAmount) || 0) + meals * MEAL_WORTH
      : 0);

  return {
    name,
    keyName: idNmbr ? micpalByIdNmbr.get(idNmbr) || "" : "",
    ID_nmbr: idNmbr,
    isGlobal,
    // קבלן (contractor) employees are excluded from the export entirely.
    contractor: isContractorRow(dbEmp),
    new_wage_type: newWageType,
    // employee default effective hourly rate, used by the Shiklulit exporter to
    // decide which roles map to base component code 1 vs 31.
    defaultWage: hourlyWage,
    roleBreakdown,
    hourlyMinGross,
    vacation: "",
    hourlyWage: isGlobal ? "" : (hourlyWage ?? ""),
    workdays: isGlobal ? "" : workdays || "",
    workdaysRaw: workdays || 0,
    // recordType=4 attendance (see derivation above). Consumed by the
    // Shiklulit exporter; the Micpal exporter ignores these fields.
    actualWorkDays,
    actualWorkHours,
    hours100: isGlobal ? "" : h100 || "",
    wage125: !isGlobal && hourlyWage != null && h125 ? hourlyWage * 1.25 : "",
    hours125: isGlobal ? "" : h125 || "",
    wage150: !isGlobal && hourlyWage != null && h150 ? hourlyWage * 1.5 : "",
    hours150: isGlobal ? "" : h150 || "",
    hoursSum: isGlobal ? "" : h100 + h125 + h150 || "",
    shabbat: isGlobal ? "" : shabbat || "",
    holiday: isGlobal ? "" : holiday || "",
    net: netFlag,
    // The row's resolved wage type (role override or employee default) — lets
    // downstream tlush component classification distinguish "true" net types
    // (hourly_net, global_net) from hourly_min_net, which `net`/netFlag alone
    // can't (it's just "does the type end in _net").
    netKind: effectiveWageType || null,
    travel: travelAmount,
    // השלמה (completion) is intentionally excluded from the export — always
    // blank. The Micpal exporter keeps the column but emits no value; tips are
    // likewise never exported.
    completion: "",
    bonus,
    amount,
    // ארוחות (meal count) + שווי ארוחות (per-meal worth). Shiklulit: recordType
    // 2 / componentCode 21, rate = mealWorth, qty = meals. Micpal: appended
    // ארוחות / שווי ארוחות columns.
    meals,
    mealWorth: MEAL_WORTH,
    // מפרעה מטיפים — Shiklulit recordType 3 / componentCode 21, rate = amount.
    inAdvance,
    standardDays: stdDays ?? "",
    standardHours: stdHours ?? "",
  };
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 50,
  },
});

const parseUpload = upload.array("files");

// Normalize a name for comparison: strip Hebrew geresh, bidi/zero-width
// control characters, apostrophe-family glyphs, then NFC-normalize, trim,
// and collapse whitespace.  Mirrors the client-side normalization in
// Shifts.js so server-side matching (attach-phones, extract dedup) agrees
// with what the user sees in the wizard.
const normName = (s) =>
  String(s == null ? "" : s)
    .replace(/[​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/[׳'‘’‚‛`´ʹʻ-ʿ]/g, "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");

// Build the set of identity keys for a single employee record. A row is
// considered "the same employee" if any of its keys intersects another's.
// Both an ID-based key and a name-based key are emitted when available, so
// that a DB row stored only by name still matches an xlsx row that now has
// an ID (and vice versa).
const matchKeysOf = (e) => {
  const out = new Set();
  const idn = String(e.ID_nmbr == null ? "" : e.ID_nmbr).trim();
  const nm = normName(e.name);
  if (idn) out.add(`id:${idn}`);
  if (nm) out.add(`name:${nm}`);
  return out;
};

// Back-compat single-key helper for callers that just need any one key.
const matchKey = (e) => {
  const keys = matchKeysOf(e);
  return keys.values().next().value || `name:`;
};

// ── Shift-employee roster (Tabit "רשימת עובדים" export) ────────────────────
// A single parser shared by /employees/parse-phone-xlsx (phone attachment) and
// the /shift-employees/* loader. The sheet has a title row, a blank row, then a
// header row (~row 4) with: שם משתמש / קבוצה / פעיל / שם פרטי / שם משפחה /
// כתובת אימייל / טלפון נייד / מזהה שעון / תפקידים.
//
// Tabit bakes a leading "*" onto the first name and a " - <role/branch>" suffix
// onto the family name (see the tabit-name-suffix note). We keep BOTH the raw,
// in-sheet names (so existing name-matching against shift sheets still works)
// and cleaned first/family + the stripped suffix (for the roster display).
const ROSTER_HEADERS = {
  username: ["שם משתמש"],
  active: ["פעיל"],
  name: ["שם פרטי", "שם מלא"],
  family: ["שם משפחה"],
  email: ["כתובת אימייל", "אימייל", "מייל", 'דוא"ל'],
  phone: ["טלפון נייד", "טלפון", "נייד", "פלאפון", "מספר טלפון"],
  id: ["מספר זהות", "תעודת זהות", 'ת"ז', "ת.ז.", "תז"],
  clockId: ["מזהה שעון"],
  roles: ["תפקידים", "תפקיד"],
};

const rosterNorm = (s) => String(s == null ? "" : s).trim();
const rosterCellText = (c) => {
  if (c == null) return "";
  const v = c.value;
  if (v == null) return "";
  if (typeof v === "object") {
    if (typeof v.text === "string") return v.text;
    if (v.richText) return v.richText.map((p) => p.text || "").join("");
    if (v.result != null) return String(v.result);
  }
  return String(v);
};
// Strip the leading "*" Tabit adds to first names.
const stripNameStar = (s) => rosterNorm(s).replace(/^\*+\s*/, "");
// Split "ברקוביץ - מלצר לה בראצה" into { family, suffix }.
const splitFamilySuffix = (s) => {
  const v = rosterNorm(s);
  const idx = v.indexOf(" - ");
  if (idx === -1) return { family: v, suffix: "" };
  return { family: v.slice(0, idx).trim(), suffix: v.slice(idx + 3).trim() };
};
const cleanPhoneDigits = (s) => rosterNorm(s).replace(/[^\d+]/g, "");

// Parse a roster workbook buffer. Returns { headerRow, cols, rows } where each
// row keeps a record only when it carries at least one identity key
// (username / phone / clock_id). Throws on an empty workbook.
async function parseEmployeeRosterXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheet = wb.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    throw new Error("empty workbook");
  }
  const scoreHeaderRow = (rowIdx) => {
    let hits = 0;
    sheet.getRow(rowIdx).eachCell({ includeEmpty: false }, (cell) => {
      const t = rosterNorm(rosterCellText(cell));
      for (const labels of Object.values(ROSTER_HEADERS)) {
        if (labels.some((l) => t === l)) hits += 1;
      }
    });
    return hits;
  };
  let headerRow = 1;
  let best = 0;
  for (let r = 1; r <= Math.min(sheet.rowCount, 15); r++) {
    const h = scoreHeaderRow(r);
    if (h > best) {
      best = h;
      headerRow = r;
    }
  }
  const cols = {};
  sheet.getRow(headerRow).eachCell({ includeEmpty: false }, (cell, col) => {
    const t = rosterNorm(rosterCellText(cell));
    for (const [key, labels] of Object.entries(ROSTER_HEADERS)) {
      if (cols[key]) continue;
      if (labels.some((l) => t === l || t.includes(l))) cols[key] = col;
    }
  });
  const rows = [];
  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cellOf = (key) =>
      cols[key] ? rosterNorm(rosterCellText(row.getCell(cols[key]))) : "";
    const username = cellOf("username");
    const phone = cleanPhoneDigits(cellOf("phone"));
    const clock_id = cellOf("clockId");
    // Skip title / spacer / junk rows: a real employee carries at least one key.
    if (!username && !phone && !clock_id) continue;
    const firstRaw = cellOf("name");
    const familyRaw = cellOf("family");
    const { family } = splitFamilySuffix(familyRaw);
    const activeRaw = cellOf("active");
    rows.push({
      // Roster fields (the only ones persisted): keys + cleaned names.
      username: username || null,
      first_name: stripNameStar(firstRaw) || null,
      family_name: family || null,
      clock_id: clock_id || null,
      phone: phone || null,
      // Extra fields kept only for the legacy parse-phone-xlsx consumer; not
      // stored in shift_employees.
      first_name_raw: firstRaw || null,
      family_name_raw: familyRaw || null,
      id_nmbr: cellOf("id") || null,
      active: !activeRaw || activeRaw === "פעיל",
    });
  }
  return { headerRow, cols, rows };
}

// Normalize a username for comparison (trim + lowercase; usernames are often an
// email local-part or a phone, so case-fold to be safe).
const normUser = (s) => String(s == null ? "" : s).trim().toLowerCase();

// Categorize parsed roster rows against the company's existing roster.
// Keys: clock_id, phone, username. See the plan's matching model.
//   NEW       – no existing row shares any key
//   UPDATE    – exactly one match, all shared keys agree, some stored field differs
//   UNCHANGED – exactly one match, everything equal
//   CONFLICT  – a shared key differs, or the row matches >1 existing record
const NON_KEY_FIELDS = ["first_name", "family_name"];
const categorizeRoster = (incomingRows, existingRows) => {
  const byClock = new Map();
  const byPhone = new Map();
  const byUser = new Map();
  const push = (map, k, v) => {
    if (!k) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(v);
  };
  for (const e of existingRows) {
    push(byClock, e.clock_id ? String(e.clock_id).trim() : "", e);
    push(byPhone, e.phone ? String(e.phone).trim() : "", e);
    push(byUser, e.username ? normUser(e.username) : "", e);
  }
  const news = [];
  const updates = [];
  let unchanged = 0;
  const conflicts = [];

  for (const inc of incomingRows) {
    const cand = new Map();
    for (const m of byClock.get(inc.clock_id ? String(inc.clock_id).trim() : "") || [])
      cand.set(m.id, m);
    for (const m of byPhone.get(inc.phone ? String(inc.phone).trim() : "") || [])
      cand.set(m.id, m);
    for (const m of byUser.get(inc.username ? normUser(inc.username) : "") || [])
      cand.set(m.id, m);
    const matches = [...cand.values()];

    if (matches.length === 0) {
      news.push(inc);
      continue;
    }

    // For a single match, look at the keys present on BOTH sides.
    const differingKeysFor = (m) => {
      const diff = [];
      if (inc.clock_id && m.clock_id && String(inc.clock_id) !== String(m.clock_id))
        diff.push("clock_id");
      if (inc.phone && m.phone && String(inc.phone) !== String(m.phone))
        diff.push("phone");
      if (inc.username && m.username && normUser(inc.username) !== normUser(m.username))
        diff.push("username");
      return diff;
    };

    if (matches.length === 1) {
      const m = matches[0];
      const keyDiff = differingKeysFor(m);
      if (keyDiff.length === 0) {
        const changed = NON_KEY_FIELDS.filter(
          (f) => (inc[f] || "") !== (m[f] || ""),
        );
        if (changed.length === 0) {
          unchanged += 1;
        } else {
          updates.push({ id: m.id, changed, incoming: inc, existing: m });
        }
        continue;
      }
    }
    // A key changed, or the row collides with several existing records.
    conflicts.push({
      incoming: inc,
      matches: matches.map((m) => ({
        id: m.id,
        row: m,
        differingKeys: differingKeysFor(m),
      })),
      suggested: matches.length === 1 ? "update" : "create",
    });
  }
  return { news, updates, unchanged, conflicts };
};

// Merge parsed roster rows from several files into one deduped set, using the
// same 3-key (clock_id / phone / username) union logic: a row that shares any
// key with an earlier one merges into it (fills missing fields; later non-empty
// values win). Lets the loader accept multiple files as one combined roster.
const mergeIncomingRoster = (rowsLists) => {
  const merged = [];
  const byClock = new Map();
  const byPhone = new Map();
  const byUser = new Map();
  const link = (row) => {
    if (row.clock_id) byClock.set(String(row.clock_id).trim(), row);
    if (row.phone) byPhone.set(String(row.phone).trim(), row);
    if (row.username) byUser.set(normUser(row.username), row);
  };
  for (const rows of rowsLists) {
    for (const inc of rows) {
      const hit =
        (inc.clock_id && byClock.get(String(inc.clock_id).trim())) ||
        (inc.phone && byPhone.get(String(inc.phone).trim())) ||
        (inc.username && byUser.get(normUser(inc.username))) ||
        null;
      if (hit) {
        for (const f of Object.keys(inc)) {
          if (inc[f] != null && inc[f] !== "") hit[f] = inc[f];
        }
        link(hit);
      } else {
        const row = { ...inc };
        merged.push(row);
        link(row);
      }
    }
  }
  return merged;
};

// The phones of a branch's roster rows → employees.phone, matched like /employees/attach-phones (ID number, then
// the name in four orders); only active rows. A phone another employee of the branch has already fails on the
// UNIQUE (rest, phone) key and is reported in errors (often the same person twice — see the Sync dialog).
async function attachRosterPhones(rest, rows) {
  const [empRows] = await executeSql(
    "SELECT employee_id, name, ID_nmbr, phone FROM employees WHERE rest = :rest AND active = 1 AND duplicate IS NULL",
    { rest },
  );
  const byId = new Map();
  const byName = new Map();
  const phoneOf = new Map();
  for (const r of empRows || []) {
    if (r.ID_nmbr) byId.set(String(r.ID_nmbr).trim(), r.employee_id);
    if (r.name) byName.set(normName(r.name), r.employee_id);
    phoneOf.set(r.employee_id, r.phone || null);
  }
  const out = { updated: 0, unchanged: 0, unmatched: 0, skipped: 0, unmatchedNames: [], errors: [] };
  for (const row of rows) {
    if (!row.active || !row.phone) {
      out.skipped += 1;
      continue;
    }
    const first = row.first_name_raw || "";
    const fam = row.family_name_raw || "";
    let id = row.id_nmbr ? byId.get(String(row.id_nmbr).trim()) : null;
    for (const c of [`${first} ${fam}`, `${fam} ${first}`, first, fam]) {
      if (id) break;
      const key = normName(c);
      if (key && byName.has(key)) id = byName.get(key);
    }
    if (!id) {
      out.unmatched += 1;
      out.unmatchedNames.push(`${first} ${fam}`.trim());
      continue;
    }
    if (phoneOf.get(id) === row.phone) {
      out.unchanged += 1;
      continue;
    }
    try {
      await executeSql("UPDATE employees SET phone = :phone WHERE employee_id = :id", { id, phone: row.phone });
      out.updated += 1;
    } catch (e) {
      out.errors.push({ employee_id: id, name: `${first} ${fam}`.trim(), issue: e.message });
    }
  }
  return out;
}

/**
 * The Shift loader without the Excel file, for the daily job: the Tabit Shift employee list (/api/employees/ of
 * every app of each branch) → shift_employees, like Employees → Shift loader: new people are inserted, a changed
 * name is updated; a CONFLICT (a key changed, or several matches) is NOT applied — it waits for a person in the
 * Shift loader and is reported. Then the phones → employees.phone (attachRosterPhones). Only active people.
 * dryRun: counts only.
 */
export async function syncTabitShiftEmployees({ dryRun = false, rests = null } = {}) {
  const { TabitShiftClient, tabitShiftConfig, employeesToRoster } = await import("../uploads/tabitShift.js");
  const branches = (RESTAURANTS.restaurants || [])
    .flatMap((g) => (g.branches || []).filter((b) => (b.tabit_shift || []).length))
    .filter((b) => !rests || rests.includes(b.id));
  const client = new TabitShiftClient(tabitShiftConfig());
  await client.login(tabitShiftConfig());
  const results = [];
  try {
    for (const b of branches) {
      const base = { rest: b.id, branch: b.name, apps: b.tabit_shift };
      try {
        const company = companyIdForBranch(b.id);
        if (!company) throw new Error("no company for the branch");
        const lists = [];
        for (const app of b.tabit_shift) {
          await client.switchApp(app);
          // only the active people (the "employees-active" export): the API also returns everyone who ever left
          // or was deleted, and Tabit gives their clock ids to new people → false conflicts and old names
          lists.push(employeesToRoster(await client.employees()).filter((r) => r.active));
        }
        const rows = mergeIncomingRoster(lists);
        const [existing] = await executeSql("SELECT * FROM shift_employees WHERE company = :company", { company });
        const { news, updates, unchanged, conflicts } = categorizeRoster(rows, existing || []);
        const result = {
          tabitEmployees: rows.length,
          inserted: 0,
          updated: 0,
          unchanged,
          conflicts: conflicts.map((c) => ({
            name: [c.incoming.first_name, c.incoming.family_name].filter(Boolean).join(" "),
            keys: [...new Set(c.matches.flatMap((m) => m.differingKeys))],
            matches: c.matches.length,
          })),
          errors: [],
        };
        if (dryRun) {
          results.push({ ...base, status: "DRY_RUN", result: { ...result, inserted: news.length, updated: updates.length } });
          continue;
        }
        const params = (row) => ({
          company,
          rest: b.id,
          username: row.username || null,
          first_name: row.first_name || null,
          family_name: row.family_name || null,
          clock_id: row.clock_id != null ? String(row.clock_id) : null,
          phone: row.phone != null ? String(row.phone) : null,
        });
        for (const row of news) {
          try {
            await executeSql(
              `INSERT INTO shift_employees (company, rest, username, first_name, family_name, clock_id, phone)
               VALUES (:company, :rest, :username, :first_name, :family_name, :clock_id, :phone)`,
              params(row),
            );
            result.inserted += 1;
          } catch (e) {
            result.errors.push({ name: row.first_name, issue: e.message });
          }
        }
        for (const u of updates) {
          try {
            await executeSql(
              `UPDATE shift_employees SET rest = :rest, username = :username, first_name = :first_name,
                 family_name = :family_name, clock_id = :clock_id, phone = :phone
               WHERE id = :id AND company = :company`,
              { ...params(u.incoming), id: u.id },
            );
            result.updated += 1;
          } catch (e) {
            result.errors.push({ id: u.id, issue: e.message });
          }
        }
        result.phones = await attachRosterPhones(b.id, rows);
        results.push({ ...base, status: result.errors.length || result.phones.errors.length ? "PARTIAL" : "OK", result });
      } catch (e) {
        results.push({ ...base, status: "FAILED", error: e.message });
      }
    }
  } finally {
    await client.logout();
  }
  return results;
}

async function fetchExistingKeys(rest) {
  if (!rest) return new Set();
  const [rows] = await executeSql(
    "SELECT ID_nmbr, name FROM employees WHERE rest = :rest",
    { rest },
  );
  const set = new Set();
  for (const r of rows || []) {
    for (const k of matchKeysOf({ ID_nmbr: r.ID_nmbr, name: r.name })) {
      set.add(k);
    }
  }
  return set;
}

async function resolveEmployeeId(rest, emp) {
  if (emp.ID_nmbr) {
    const [rows] = await executeSql(
      "SELECT employee_id FROM employees WHERE rest = :rest AND ID_nmbr = :id LIMIT 1",
      { rest, id: String(emp.ID_nmbr).trim() },
    );
    if (rows && rows[0]) return rows[0].employee_id;
  }
  if (emp.name) {
    const [rows] = await executeSql(
      "SELECT employee_id FROM employees WHERE rest = :rest AND name = :name LIMIT 1",
      { rest, name: String(emp.name).trim() },
    );
    if (rows && rows[0]) return rows[0].employee_id;
  }
  return null;
}

// Load the per-employee export context for a restaurant+month: DB employee
// records (with per-role wages + contractor flag), the payroll-soft number map,
// standard days/hours, and the branch's payroll software. Shared by the export
// and tlush routes.
// Load this restaurant's active employees keyed by (trimmed) name, each
// annotated with `rolesByName` (compound-wage role entries keyed by role
// name). Shared by loadExportCtx (export/tlush) and /extract (break-rule
// wage-type lookups) so both see the same wage config.
async function loadEmpByName(rest) {
  const [empRows] = await executeSql(
    "SELECT name, ID_nmbr, travel, maxTravel, hourly_wage, wage_type, new_wage_type, wage, roles, contractor FROM employees WHERE rest = :rest AND active = 1 AND duplicate IS NULL",
    { rest },
  );
  const empByName = new Map();
  for (const e of empRows || []) {
    if (!e.name) continue;
    let roles = [];
    if (e.roles) {
      try {
        roles = typeof e.roles === "string" ? JSON.parse(e.roles) : e.roles;
      } catch {
        roles = [];
      }
    }
    const rolesByName = {};
    for (const r of normalizeRoles(roles)) {
      if (r && r.role) rolesByName[String(r.role).trim()] = r;
    }
    e.rolesByName = rolesByName;
    empByName.set(String(e.name).trim(), e);
  }
  return empByName;
}

// Resolve whether a given (employee name, role) pair is currently configured
// as an hourly-min wage type (role-level type, falling back to the
// employee-level type) — tip-based shifts that the break rule excludes.
// Unknown employees/roles (e.g. not yet saved to the DB) resolve to false,
// same as every other wage-type-dependent rule in this file.
const isHourlyMinRoleFor = (empByName) => (name, role) => {
  const dbEmp = empByName.get(String(name || "").trim());
  if (!dbEmp) return false;
  const roleEntry = dbEmp.rolesByName && dbEmp.rolesByName[String(role || "").trim()];
  const roleType = (roleEntry && roleEntry.new_wage_type) || dbEmp.new_wage_type;
  return !!roleType && roleType.startsWith("hourly_min_");
};

async function loadExportCtx(rest, month) {
  const empByName = await loadEmpByName(rest);
  const [micpalRows] = await executeSql(
    "SELECT keyName, ID_nmbr FROM payroll_soft_ix WHERE ID_nmbr IS NOT NULL",
    {},
  );
  const micpalByIdNmbr = new Map();
  for (const m of micpalRows || []) {
    if (m.ID_nmbr) micpalByIdNmbr.set(String(m.ID_nmbr).trim(), m.keyName);
  }
  const ctx = {
    empByName,
    micpalByIdNmbr,
    stdDays: workingDaysFor(month),
    stdHours: workingHoursFor(month),
    minHourlyWage: Number(process.env.MIN_HOURLY_WAGE) || 35.4,
  };
  const payrollSoft = payrollSoftForBranch(rest) || "mic";
  return { ctx, payrollSoft };
}

// The Micpal / Shiklulit import file, rendered FROM the tlush of the
// exportable employees (classifyForExport). Used by /save-export and
// /export-file.
export async function renderImportFile(classified, opts) {
  const { rest, month, payrollSoft } = opts;
  const exportableTlushes = classified
    .filter((c) => c.exportable && c.tlush)
    .map((c) => c.tlush);
  const company = micCompanyForBranch(rest) || String(opts.company || "").trim();
  const restLabel = String(opts.restLabel || rest);
  const [y, m] = month.split("-");
  const monthInt = m ? String(Number(m)) : "";
  const workMonth = Number(monthInt);
  const safeRest = restLabel.replace(/[^\w֐-׿.-]+/g, "_");
  let buf;
  let filename;
  // Rate-conflict alerts: same recordType+componentCode with differing rates
  // for one employee (can't merge into a single Shiklulit line).
  const alerts = [];
  // Micpal only: a 3rd+ distinct rate for an employee, excluded from the
  // export entirely (see buildMicRows/groupRoleBreakdownByRate — only 2
  // rate slots exist) and needing manual handling.
  const excludedRates = [];
  if (payrollSoft === "shik") {
    const allRows = [];
    for (const t of exportableTlushes) {
      // Merge identical (recordType, componentCode, rate) rows by summing
      // quantity; flag differing-rate duplicates for the same employee.
      const rows = mergeShikRows(tlushToShikRows(t, workMonth));
      for (const r of rows) allRows.push(r);
      for (const c of detectShikRateConflicts(rows)) {
        alerts.push({
          employeeNumber: t.employeeNumber ?? null,
          name: t.name || "",
          ID_nmbr: t.ID_nmbr || "",
          recordType: c.recordType,
          componentCode: c.componentCode,
          rates: c.rates,
        });
      }
    }
    buf = await writeShikRowsXlsx(allRows);
    filename = `siklulit_import_${safeRest}_${month || "month"}.xlsx`;
  } else {
    const xl = new MicpImportXL({ company, year: y || "", month: monthInt });
    // Sorted by employee number (מס עובד) — a stable sort keeps a
    // multi-row employee's rows adjacent since they share a number.
    const sortedTlushes = [...exportableTlushes].sort((a, b) => {
      const an = Number(a.employeeNumber);
      const bn = Number(b.employeeNumber);
      if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
      return String(a.employeeNumber ?? "").localeCompare(
        String(b.employeeNumber ?? ""),
      );
    });
    buf = await xl.generate(sortedTlushes.flatMap(tlushToMicRows));
    filename = `micpal_import_${safeRest}_${month || "month"}.xlsx`;
    // 3rd+ distinct rate for an employee — excluded from the export
    // entirely (Micpal's row format only fits 2), needs manual handling.
    for (const t of exportableTlushes) {
      for (const g of t.excludedRateGroups || []) {
        excludedRates.push({
          employeeNumber: t.employeeNumber ?? null,
          name: t.name || "",
          ID_nmbr: t.ID_nmbr || "",
          rate: g.rate,
          hours: g.hours,
        });
      }
    }
  }
  return {
    buf,
    filename,
    exported: exportableTlushes.length,
    alerts,
    excludedRates,
  };
}

// Fill one worksheet with the same per-component layout the on-screen
// תלוש view uses. Shared by both the "has micpal number" and "no micpal
// number" pages of /export-tlush-xlsx and the Local API's saved-month file.
export function fillTlushSheet(ws, employees) {
  ws.views = [{ rightToLeft: true }];
  ws.columns = [
    { header: "שם", key: "name", width: 22 },
    { header: "מס' עובד", key: "employeeNumber", width: 12 },
    { header: "קוד", key: "code", width: 10 },
    { header: "רכיב", key: "label", width: 20 },
    { header: "תעריף", key: "wage", width: 12, style: { numFmt: "0.00" } },
    { header: "כמות", key: "quantity", width: 12, style: { numFmt: "0.00" } },
    { header: "התשלום", key: "payment", width: 14, style: { numFmt: "0.00" } },
  ];
  ws.getRow(1).font = { bold: true };

  // Highlight נטו lines — both individual components and the total rows
  // (bold) — with orange text, matching the on-screen תלוש view.
  const NET_LINE_FONT = { color: { argb: "FFF57C00" } };
  const NET_FONT = { bold: true, color: { argb: "FFF57C00" } };
  const markNetRow = (row) => {
    row.font = NET_FONT;
  };

  let grandNetTotal = 0;
  let grandGrossTotal = 0;
  let employeeCount = 0;
  // השלמה אמיתית (display only, not exported): a line per employee and a total, outside the net/gross totals.
  let grandReal = 0;
  let anyReal = false;
  const REAL_FONT = { italic: true, color: { argb: "FF1565C0" } };
  for (const e of employees) {
    const comps = Array.isArray(e.components) ? e.components : [];
    if (comps.length === 0) continue;
    employeeCount++;
    let netTotal = 0;
    let grossTotal = 0;
    const excludedHours = (e.excludedRateGroups || []).reduce(
      (s, g) => s + (Number(g.hours) || 0),
      0,
    );
    comps.forEach((c, ci) => {
      const quantity = Number(c.quantity) || 0;
      const wage = Number(c.wage) || 0;
      const payment = quantity * wage;
      if (c.netGross === "net") netTotal += payment;
      else grossTotal += payment;
      const row = ws.addRow({
        // Name/employee number only on the first row of this employee's
        // block — blank on the rest, matching the on-screen table. A ⚠
        // suffix flags employees with a genuine second rate (exported as a
        // real second Micpal row, same employee number — see
        // buildMicRows); a second ⚠ flags hours excluded entirely (a 4th+
        // rate — more than the 3 rates the export supports) that still
        // need to be paid manually.
        name:
          ci === 0
            ? (e.name || "") +
              (e.mixedRates ? " ⚠ (תעריפים מעורבים)" : "") +
              (excludedHours > 0
                ? ` ⚠ (${excludedHours.toFixed(2)}ש לא כלולות)`
                : "")
            : "",
        employeeNumber: ci === 0 ? (e.employeeNumber ?? "") : "",
        code: c.code ?? "",
        label: c.label || "",
        quantity,
        wage,
        payment,
      });
      if (c.netGross === "net") row.font = NET_LINE_FONT;
    });
    const hasNet = comps.some((c) => c.netGross === "net");
    const hasGross = comps.some((c) => c.netGross === "gross");
    if (hasNet) {
      markNetRow(ws.addRow({ label: 'סה"כ נטו', payment: netTotal }));
    }
    if (hasGross) {
      ws.addRow({ label: 'סה"כ ברוטו', payment: grossTotal }).font = {
        bold: true,
      };
    }
    const real = e.realCompletion == null || e.realCompletion === "" ? null : Number(e.realCompletion);
    if (real != null && Number.isFinite(real)) {
      ws.addRow({ label: "השלמה אמיתית (לא בייצוא)", payment: real }).font = REAL_FONT;
      grandReal += real;
      anyReal = true;
    }
    grandNetTotal += netTotal;
    grandGrossTotal += grossTotal;
  }

  // Grand totals across all employees, at the very bottom of the sheet.
  // The first total line shows the number of employees in the name column.
  const countName = `${employeeCount} עובדים`;
  const hasAnyNet = employees.some((e) =>
    (e.components || []).some((c) => c.netGross === "net"),
  );
  const hasAnyGross = employees.some((e) =>
    (e.components || []).some((c) => c.netGross === "gross"),
  );
  if (hasAnyNet) {
    markNetRow(
      ws.addRow({ name: countName, label: 'סה"כ נטו כללי', payment: grandNetTotal }),
    );
  }
  if (hasAnyGross) {
    ws.addRow({
      name: hasAnyNet ? "" : countName,
      label: 'סה"כ ברוטו כללי',
      payment: grandGrossTotal,
    }).font = { bold: true };
  }
  if (anyReal) {
    ws.addRow({ label: 'סה"כ השלמה אמיתית (לא בייצוא)', payment: grandReal }).font = { ...REAL_FONT, bold: true };
  }
}

// The payslip Excel (kind "tlush") or the Micpal / Shiklulit import file (kind "import") of a SAVED payroll
// month, built from the tlush stored with each employee when the month was saved — the same files as the Shifts
// page's Export, as of the last save. For the Local API (Joya HQ). One person = one employee number (else ID
// number, else employee id): when a month has saved rows under two names, the row saved last counts.
// null when the month has no saved payroll.
export async function savedPayrollFile(rest, month, kind, restLabel) {
  const [rows] = await executeSql(
    `SELECT p.employee_id, p.tlush, e.ID_nmbr
       FROM payroll p JOIN employees e ON e.employee_id = p.employee_id
      WHERE p.rest = :rest AND p.month = :month
      ORDER BY p.updated_at`,
    { rest, month },
  );
  if (!rows || rows.length === 0) return null;
  const people = new Map();
  for (const r of rows) {
    let t = r.tlush;
    if (typeof t === "string") {
      try {
        t = JSON.parse(t);
      } catch {
        t = null;
      }
    }
    if (!t || !Array.isArray(t.components) || t.components.length === 0) continue;
    const key = t.employeeNumber != null ? `n:${t.employeeNumber}` : r.ID_nmbr ? `i:${String(r.ID_nmbr).trim()}` : `e:${r.employee_id}`;
    people.set(key, t);
  }
  const tlushes = [...people.values()];
  const withNumber = tlushes.filter((t) => t.employeeNumber != null && String(t.employeeNumber).trim() !== "");
  const label = String(restLabel || rest);
  const safeRest = label.replace(/[^\w֐-׿.-]+/g, "_");
  if (kind === "tlush") {
    const wb = new ExcelJS.Workbook();
    fillTlushSheet(wb.addWorksheet("עם מספר מיקפל"), withNumber);
    fillTlushSheet(wb.addWorksheet("ללא מספר מיקפל"), tlushes.filter((t) => !withNumber.includes(t)));
    return {
      buf: Buffer.from(await wb.xlsx.writeBuffer()),
      filename: `tlush_${safeRest || "export"}_${month}.xlsx`,
      employees: tlushes.length,
      withoutNumber: tlushes.length - withNumber.length,
    };
  }
  const payrollSoft = payrollSoftForBranch(rest) || "mic";
  const file = await renderImportFile(
    withNumber.map((tlush) => ({ exportable: true, tlush })),
    { rest, month, restLabel: label, payrollSoft },
  );
  return {
    buf: Buffer.from(file.buf),
    filename: file.filename,
    payrollSoft,
    employees: file.exported,
    withoutNumber: tlushes.length - withNumber.length,
    alerts: file.alerts.length,
    excludedRates: file.excludedRates.length,
  };
}

const isFiniteNum = (v) => v != null && v !== "" && Number.isFinite(Number(v));

// Classify one employee for export and (when exportable) build its tlush.
// Unexportable reasons: contractor / no_number / no_wage / incomplete.
function classifyForExport(emp, ctx, payrollSoft, workMonth, incompleteSet) {
  const row = buildExportRow(emp, ctx);
  // "דמה" placeholder identities (number 9999) are dropped entirely — not
  // exported, not shown, not reported as unexportable.
  if (isDummyKeyName(row.keyName)) {
    return {
      emp,
      row,
      name: row.name,
      ID_nmbr: row.ID_nmbr,
      employeeNumber: row.keyName || null,
      dummy: true,
      exportable: false,
      reasons: ["dummy"],
      tlush: null,
    };
  }
  const reasons = [];
  if (row.contractor) reasons.push("contractor");
  if (!row.keyName) reasons.push("no_number");
  const hasAnyRate =
    row.isGlobal ||
    isFiniteNum(row.hourlyWage) ||
    (row.roleBreakdown || []).some((rb) => isFiniteNum(rb.rate));
  if (!hasAnyRate) reasons.push("no_wage");
  if (incompleteSet && incompleteSet.has(String(emp.name || "").trim()))
    reasons.push("incomplete");
  // The tlush (pay breakdown) is still buildable without a micpal number —
  // only the actual Micpal/Shiklulit import needs one. Build it whenever no
  // OTHER blocking reason applies, so a "no_number" employee still has
  // components to show/export (e.g. on the tlush export's second sheet),
  // while `exportable` below still requires reasons to be fully empty and so
  // stays false for them, keeping the real payroll-software export gated.
  let tlush = null;
  if (reasons.filter((r) => r !== "no_number").length === 0) {
    try {
      tlush = buildTlush(row, payrollSoft, { workMonth });
    } catch {
      reasons.push("build_error");
    }
  }
  return {
    emp,
    row,
    name: row.name,
    ID_nmbr: row.ID_nmbr,
    employeeNumber: row.keyName || null,
    exportable: reasons.length === 0,
    reasons,
    tlush,
  };
}

// An extract result (Excel files or Tabit Shift reports) → the /extract response: every employee, and the ones
// not in the employees table yet.
async function extractResponse(rest, result) {
  const { employees, exceptions, month, shiftIssues, hourCapWarnings } = result;
  const existingKeys = await fetchExistingKeys(rest);
  const newOnly = employees.filter((e) => {
    for (const k of matchKeysOf(e)) {
      if (existingKeys.has(k)) return false;
    }
    return true;
  });

  const newRows = newOnly.map((e) => ({
    rest,
    name: e.name,
    ID_nmbr: e.ID_nmbr,
    clockId: e.clockId ?? null,
    roles: e.roles,
    payroll_data: e.payroll_data,
  }));

  const allRows = employees.map((e) => ({
    rest,
    name: e.name,
    ID_nmbr: e.ID_nmbr,
    clockId: e.clockId ?? null,
    roles: e.roles,
    payroll_data: e.payroll_data,
    role_extras: e.role_extras || {},
    workdays: e.workdays,
    global: e.global,
    netGross: e.netGross,
    work_dates: Array.isArray(e.work_dates) ? e.work_dates : [],
    daily_breakdown:
      e.daily_breakdown && typeof e.daily_breakdown === "object"
        ? e.daily_breakdown
        : {},
    daily_hours:
      e.daily_hours && typeof e.daily_hours === "object" ? e.daily_hours : {},
    notes: Array.isArray(e.notes) ? e.notes : [],
  }));

  return {
    employees: newRows,
    allEmployees: allRows,
    month,
    exceptions,
    shiftIssues: shiftIssues || [],
    hourCapWarnings: hourCapWarnings || [],
    totalExtracted: employees.length,
    alreadyExisting: employees.length - newOnly.length,
  };
}

// The Shifts page's whole process for one branch-month, WITHOUT saving (owner 2026-12-05: "when payroll's Excel is requested go
// through the process of the admin — update from Tabit, create the payroll data and export it by this format — with the shift
// error list"): refresh = read the month from Tabit Shift again (as the page's "Update from Tabit"; writes tabit_shift_reports),
// then the extraction (the shift issues, the exceptions, the hour-cap warnings), the saved advances kept (keepSavedAdvance, as the
// page does), every employee classified for export (contractor / no number / no wage → reasons) with its tlush. null when the
// month has no Tabit report. Used by the Local API /payroll/build (Joya's payroll files).
export async function buildMonthPayroll(rest, month, { refresh = false, by = null } = {}) {
  let refreshed = null;
  if (refresh) {
    const [r] = await fetchTabitShift({ months: [month], rests: [rest], by });
    if (!r || r.status === "FAILED") throw Object.assign(new Error(r?.error || "Tabit Shift fetch failed"), { status: 502, code: "tabit_failed" });
    if (r.result?.reportsError) throw Object.assign(new Error(r.result.reportsError), { status: 502, code: "tabit_failed" });
    refreshed = { status: r.status, employees: r.result?.employees ?? null, shifts: r.result?.shifts ?? null };
  }
  const [rows] = await executeSql(
    "SELECT app_id, report, fetched_at FROM tabit_shift_reports WHERE rest = :rest AND month = :month ORDER BY app_id",
    { rest, month },
  );
  if (!rows || rows.length === 0) return null;
  const reports = rows.map((r) => ({ app: r.app_id, report: JSON.parse(r.report) }));
  // Tabit's OWN final-report figures per person (the General summary), the rule when testing hours (owner 2027-01-02):
  // every hours figure below must settle with them — see shared/hoursReconcile.js
  const tabitByName = new Map();
  for (const { app, report } of reports)
    for (const p of reportPeople(report, app, month)) {
      const key = tabitKey(p.name);
      tabitByName.set(key, addTabitFinal(tabitByName.get(key), tabitFinal(p)));
    }
  const empByName = await loadEmpByName(rest);
  const result = extractEmployeesFromTabitReports(reports, month, {
    isHourlyMinRole: isHourlyMinRoleFor(empByName),
  });
  const out = await extractResponse(rest, result);
  let notInTabit = [];
  try {
    notInTabit = (await keepSavedAdvance(rest, month, out.allEmployees)) || [];
  } catch (err) {
    console.error("payroll/build keepSavedAdvance:", err.message);
  }
  const { ctx, payrollSoft } = await loadExportCtx(rest, month);
  const workMonth = Number(month.split("-")[1]);
  // as the page does before its export: the break hours (→ the meals component) from the daily breakdown, and the
  // השלמה אמיתית calculated from the reports (a value typed by hand on the page is not known here)
  const isHourlyMin = isHourlyMinRoleFor(empByName);
  const MIN = Number(process.env.MIN_HOURLY_WAGE) || 35.4;
  const wageFor = (name, role) => {
    const e = empByName.get(String(name || "").trim());
    if (!e) return null;
    const re = e.rolesByName?.[role];
    const type = (re && re.new_wage_type) || e.new_wage_type || "";
    if (type.startsWith("global_")) return null;
    const raw = re && re.wage != null && re.wage !== "" ? Number(re.wage) : e.wage != null ? Number(e.wage) : null;
    if (raw == null || !Number.isFinite(raw)) return null;
    return raw === -1 ? MIN : raw;
  };
  let realByName = {};
  try {
    realByName = Object.fromEntries(realCompletionFromReports(reports, month, wageFor));
  } catch (err) {
    console.error("payroll/build real completion:", err.message);
  }
  const classified = out.allEmployees
    .map((emp) => ({ ...emp, breaks: computeBreaks(emp, (role) => isHourlyMin(emp.name, role)) }))
    .map((emp) => classifyForExport(emp, ctx, payrollSoft, workMonth, null))
    .filter((c) => !c.dummy)
    .map((c) => {
      const real = realByName[String(c.name || "").trim()]?.total;
      if (c.tlush && real != null && Number.isFinite(Number(real))) c.tlush.realCompletion = Number(real);
      return c;
    });
  return {
    rest,
    month,
    payrollSoft,
    refreshed,
    reports: rows.length,
    fetchedAt: rows.reduce((m, r) => (!m || r.fetched_at < m ? r.fetched_at : m), null),
    classified,
    tabitByName,
    shiftIssues: out.shiftIssues || [],
    exceptions: out.exceptions || [],
    hourCapWarnings: out.hourCapWarnings || [],
    newEmployees: (out.employees || []).map((e) => e.name),
    notInTabit: Array.isArray(notInTabit) ? notInTabit : [],
  };
}

const tlushTotals = (t) => {
  let gross = 0;
  let net = 0;
  for (const c of Array.isArray(t?.components) ? t.components : []) {
    const pay = (Number(c.quantity) || 0) * (Number(c.wage) || 0);
    if (c.netGross === "net") net += pay;
    else gross += pay;
  }
  return { gross: Math.round(gross * 100) / 100, net: Math.round(net * 100) / 100 };
};

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
// the extraction's name key (payroll_summary.js normalize): no direction marks, one space between words
const tabitKey = (name) => String(name || "").replace(/[\u200e\u200f]/g, "").replace(/\s+/g, " ").trim();
// The hours of an extracted employee by rate, every role added (Tabit's buckets after the break rule; every hour worked,
// before the מוגבל שעות cap): { h100, h125, h150, rest150 (the Saturday / holiday part of h150), total, breaks }.
const hoursByRate = (emp) => {
  const sum = { h100: 0, h125: 0, h150: 0, rest150: 0 };
  for (const p of Object.values(emp?.payroll_data || {})) {
    sum.h100 += Number(p?.hours?.[0]) || 0;
    sum.h125 += Number(p?.hours?.[1]) || 0;
    sum.h150 += Number(p?.hours?.[2]) || 0;
    sum.rest150 += Math.min(Number(p?.rest150) || 0, Number(p?.hours?.[2]) || 0);
  }
  return { h100: r2(sum.h100), h125: r2(sum.h125), h150: r2(sum.h150), rest150: r2(sum.rest150), total: r2(sum.h100 + sum.h125 + sum.h150), breaks: r2(emp?.breaks) };
};

/** A built month as JSON for the Local API: one row per employee (no components), the totals, the issue lists. */
export function builtPayrollSummary(build) {
  const employees = build.classified.map((c) => {
    const t = c.tlush ? tlushTotals(c.tlush) : { gross: 0, net: 0 };
    const tabit = build.tabitByName?.get(tabitKey(c.name));
    return {
      name: c.name,
      employeeNumber: c.employeeNumber,
      exportable: c.exportable,
      reasons: c.reasons,
      components: c.tlush?.components?.length || 0,
      gross: t.gross,
      net: t.net,
      hours: Math.round((Number(c.row?.totalHours ?? c.row?.hours) || 0) * 100) / 100 || undefined,
      // owner 2027-01-02 ("the Micpal number and the hours by rate"): the hours at 100 / 125 / 150% of every employee,
      // whether paid or not, and per role
      hoursByRate: hoursByRate(c.emp),
      // the rule when testing hours (owner 2027-01-02): Tabit's final report of the person (100 / 125 / 150 / שבת / חג / total,
      // before breaks) and whether our hours by rate settle with it — only the break rule and שבת/חג inside the 150% may differ
      tabit: tabit || null,
      tabitCheck: tabit ? reconcileHours(hoursByRate(c.emp), tabit) : null,
      byRole: Object.entries(c.emp?.payroll_data || {}).map(([role, p]) => ({
        role,
        h100: r2(p?.hours?.[0]),
        h125: r2(p?.hours?.[1]),
        h150: r2(p?.hours?.[2]),
        rest150: r2(Math.min(Number(p?.rest150) || 0, Number(p?.hours?.[2]) || 0)),
      })),
    };
  });
  const withTlush = employees.filter((e) => e.components > 0);
  return {
    branch: build.rest,
    month: build.month,
    payrollSoft: build.payrollSoft,
    refreshed: build.refreshed,
    reports: build.reports,
    fetchedAt: build.fetchedAt,
    employees,
    totals: {
      employees: withTlush.length,
      exportable: employees.filter((e) => e.exportable).length,
      withoutNumber: withTlush.filter((e) => !e.employeeNumber).length,
      unexportable: employees.filter((e) => !e.exportable).length,
      gross: Math.round(withTlush.reduce((s, e) => s + e.gross, 0) * 100) / 100,
      net: Math.round(withTlush.reduce((s, e) => s + e.net, 0) * 100) / 100,
    },
    issues: {
      shifts: build.shiftIssues,
      exceptions: build.exceptions,
      hourCaps: build.hourCapWarnings,
      unexportable: employees.filter((e) => !e.exportable).map((e) => ({ name: e.name, reasons: e.reasons })),
      newEmployees: build.newEmployees,
      notInTabit: build.notInTabit,
      // every employee's hours against Tabit's final report: { checked, ok, notOk: [{ name, gaps, note }], missing }
      tabitCheck: reconcileSummary(employees),
    },
  };
}

/** The files of a built month, exactly as savedPayrollFile makes them for a saved one: kind 'tlush' | 'import'. */
export async function builtPayrollFile(build, kind, restLabel) {
  const tlushes = build.classified.filter((c) => c.tlush && Array.isArray(c.tlush.components) && c.tlush.components.length).map((c) => c.tlush);
  const withNumber = tlushes.filter((t) => t.employeeNumber != null && String(t.employeeNumber).trim() !== "");
  const label = String(restLabel || build.rest);
  const safeRest = label.replace(/[^\w֐-׿.-]+/g, "_");
  if (kind === "tlush") {
    const wb = new ExcelJS.Workbook();
    fillTlushSheet(wb.addWorksheet("עם מספר מיקפל"), withNumber);
    fillTlushSheet(wb.addWorksheet("ללא מספר מיקפל"), tlushes.filter((t) => !withNumber.includes(t)));
    return { buf: Buffer.from(await wb.xlsx.writeBuffer()), filename: `tlush_${safeRest || "export"}_${build.month}.xlsx`, employees: tlushes.length, withoutNumber: tlushes.length - withNumber.length };
  }
  const file = await renderImportFile(build.classified, { rest: build.rest, month: build.month, restLabel: label, payrollSoft: build.payrollSoft });
  return { buf: Buffer.from(file.buf), filename: file.filename, payrollSoft: build.payrollSoft, employees: file.exported, withoutNumber: tlushes.length - withNumber.length, alerts: file.alerts.length, excludedRates: file.excludedRates.length };
}

// One branch-month's payroll as the Shifts page builds a new one from the stored Tabit Shift reports
// (/extract-tabit, then the tlush of /tlush-preview), WITHOUT saving anything: [{ emp, tlush }] (emp = an
// /extract-tabit allEmployees row; tlush null when the employee is not payable, e.g. no wage). null when the
// month has no Tabit report. Used by the Local API's daily labor cost for months whose payroll is not saved.
export async function tabitMonthPayroll(rest, month) {
  const [rows] = await executeSql(
    "SELECT app_id, report FROM tabit_shift_reports WHERE rest = :rest AND month = :month ORDER BY app_id",
    { rest, month },
  );
  if (!rows || rows.length === 0) return null;
  const reports = rows.map((r) => ({ app: r.app_id, report: JSON.parse(r.report) }));
  const empByName = await loadEmpByName(rest);
  const result = extractEmployeesFromTabitReports(reports, month, {
    isHourlyMinRole: isHourlyMinRoleFor(empByName),
  });
  const { allEmployees } = await extractResponse(rest, result);
  const { ctx, payrollSoft } = await loadExportCtx(rest, month);
  const workMonth = Number(month.split("-")[1]);
  return allEmployees
    .map((emp) => classifyForExport(emp, ctx, payrollSoft, workMonth, null))
    .filter((c) => !c.dummy)
    .map((c) => ({ emp: c.emp, tlush: c.tlush }));
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TABIT_REPORTS_MISSING =
  "The table tabit_shift_reports does not exist yet (scripts/utils/create_tabit_shift_reports_table.sql). Upload the Excel files instead.";

// The months of this branch in tabit_shift_reports, newest first: [{ month, fetched_at, apps, employees }].
async function tabitReportMonths(rest) {
  const [rows] = await executeSql(
    `SELECT month, MIN(fetched_at) AS fetched_at, COUNT(*) AS apps, SUM(employees) AS employees
       FROM tabit_shift_reports WHERE rest = :rest GROUP BY month ORDER BY month DESC`,
    { rest },
  );
  return (rows || []).map((r) => ({
    month: r.month,
    fetched_at: r.fetched_at,
    apps: Number(r.apps),
    employees: Number(r.employees),
  }));
}

// An update of a saved payroll from Tabit: copy each employee's מפרעה (in_advance, typed by hand) and
// השלמה אמיתית (real_completion, when typed by hand) from the
// saved payroll rows into the new extract. One person = the saved rows with the same ID number (a person
// renamed in Tabit gets a second employees record, and a month can have a saved row for each name), else the
// same employee_id; the מפרעה comes from the row updated last. Returns the names of the saved people that the
// new extract does not have.
async function keepSavedAdvance(rest, month, allRows) {
  const [rows] = await executeSql(
    `SELECT p.employee_id, p.payroll_data, p.updated_at, e.name, e.ID_nmbr
       FROM payroll p JOIN employees e ON e.employee_id = p.employee_id
      WHERE p.rest = :rest AND p.month = :month
      ORDER BY p.updated_at`,
    { rest, month },
  );
  const personKey = (id, idNmbr) => {
    const n = String(idNmbr || "").trim();
    return n ? `n:${n}` : `e:${id}`;
  };
  const people = new Map(); // key → { name, in_advance } of the row updated last
  for (const r of rows || []) {
    let raw = r.payroll_data;
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = {};
      }
    }
    people.set(personKey(r.employee_id, r.ID_nmbr), {
      name: r.name,
      in_advance: raw?.in_advance ?? null,
      real_completion: raw?.real_completion ?? null,
    });
  }
  const matched = new Set();
  for (const row of allRows) {
    const id = await resolveEmployeeId(rest, row);
    if (id == null) continue;
    const [e] = await executeSql("SELECT ID_nmbr FROM employees WHERE employee_id = :id", { id });
    const key = personKey(id, e?.[0]?.ID_nmbr);
    if (!people.has(key) || matched.has(key)) continue;
    matched.add(key);
    row.in_advance = people.get(key).in_advance;
    row.real_completion = people.get(key).real_completion;
  }
  return [...people].filter(([k]) => !matched.has(k)).map(([, p]) => p.name);
}

const Router = () => {
  const router = express.Router();

  router.post("/extract", (req, res) => {
    parseUpload(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res
          .status(400)
          .json({ error: uploadErr.message || "upload failed" });
      }
      try {
        const rest = (req.body && req.body.rest) || "";
        const uploaded = req.files || [];
        if (uploaded.length === 0) {
          return res.status(400).json({ error: "No files uploaded" });
        }
        const items = uploaded
          .filter((f) => /\.xlsx$/i.test(f.originalname))
          .map((f) => ({ filename: f.originalname, buffer: f.buffer }));

        if (items.length === 0) {
          return res
            .status(400)
            .json({ error: "No .xlsx files found in upload" });
        }

        // Hourly-min (tip-based) roles are excluded from the break-deduction
        // rule (see extractEmployees) — only known for employees already
        // saved with a wage type configured; a brand-new employee gets the
        // deduction normally until saved and re-extracted.
        const empByName = rest ? await loadEmpByName(rest) : new Map();
        const isHourlyMinRole = isHourlyMinRoleFor(empByName);
        const result = await extractEmployees(items, {}, { isHourlyMinRole });
        res.json({
          ...(await extractResponse(rest, result)),
          processed: items.length,
        });
      } catch (err) {
        console.error("payroll/extract error:", err);
        res.status(500).json({ error: err.message || "extraction failed" });
      }
    });
  });

  // The months of this branch that the daily Tabit Shift job stored (tabit_shift_reports), for a new
  // payroll without Excel files.
  router.post("/tabit-months", async (req, res) => {
    const rest = String(req.body?.rest || "");
    if (!rest) return res.status(400).json({ error: "rest is required" });
    try {
      res.json({ months: await tabitReportMonths(rest) });
    } catch (err) {
      if (err.code === "ER_NO_SUCH_TABLE")
        return res.json({ months: [], error: TABIT_REPORTS_MISSING });
      console.error("payroll/tabit-months error:", err);
      res.status(500).json({ error: err.message || "failed" });
    }
  });

  // The same as /extract, from the stored Tabit Shift reports of one month instead of Excel files.
  // Body { rest, month, refresh, keepSaved }:
  //   refresh   — read the month from the Tabit Shift API first (replaces its tabit_shifts and
  //               tabit_shift_reports rows), for clock fixes made after the daily job;
  //   keepSaved — an update of a saved payroll: keep each employee's מפרעה (in_advance) from it, and
  //               list the saved employees that are not in Tabit any more (notInTabit).
  router.post("/extract-tabit", async (req, res) => {
    const rest = String(req.body?.rest || "");
    const month = String(req.body?.month || "");
    if (!rest || !MONTH_RE.test(month))
      return res.status(400).json({ error: "rest and month (YYYY-MM) are required" });
    if (req.body?.refresh) {
      try {
        const [r] = await fetchTabitShift({
          months: [month],
          rests: [rest],
          by: req.user?.email || null,
        });
        if (!r || r.status === "FAILED")
          return res.status(502).json({ error: r?.error || "Tabit Shift fetch failed" });
        if (r.result?.reportsError)
          return res.status(500).json({ error: r.result.reportsError });
      } catch (err) {
        console.error("payroll/extract-tabit refresh error:", err.message);
        return res.status(502).json({ error: err.message || "Tabit Shift fetch failed" });
      }
    }
    try {
      const [rows] = await executeSql(
        "SELECT app_id, report, fetched_at FROM tabit_shift_reports WHERE rest = :rest AND month = :month ORDER BY app_id",
        { rest, month },
      );
      if (!rows || rows.length === 0)
        return res.status(404).json({ error: `No Tabit Shift report of ${month} for this branch` });
      const reports = rows.map((r) => ({ app: r.app_id, report: JSON.parse(r.report) }));
      const empByName = await loadEmpByName(rest);
      const result = extractEmployeesFromTabitReports(reports, month, {
        isHourlyMinRole: isHourlyMinRoleFor(empByName),
      });
      const out = await extractResponse(rest, result);
      if (req.body?.keepSaved) out.notInTabit = await keepSavedAdvance(rest, month, out.allEmployees);
      res.json({
        ...out,
        processed: rows.length,
        fetchedAt: rows.reduce((m, r) => (!m || r.fetched_at < m ? r.fetched_at : m), null),
        months: await tabitReportMonths(rest),
      });
    } catch (err) {
      if (err.code === "ER_NO_SUCH_TABLE")
        return res.status(404).json({ error: TABIT_REPORTS_MISSING });
      console.error("payroll/extract-tabit error:", err);
      res.status(500).json({ error: err.message || "extraction failed" });
    }
  });

  router.post("/employees", async (req, res) => {
    try {
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "No employees in request body" });
      }

      let inserted = 0;
      let updated = 0;
      const errors = [];
      for (const emp of list) {
        const rest = (emp.rest || "").trim();
        const name = (emp.name || "").trim();
        if (!rest || !name) {
          errors.push({ name, issue: "missing rest or name" });
          continue;
        }
        const rolesJson = serializeRoles(emp.roles);
        // Prefer the modern compound wage ({ new_wage_type, wage }) and derive
        // the legacy global / hourly_wage / wage_type columns from it (same
        // mapping as /employees/update). Fall back to the legacy fields when the
        // compound type is absent, so older callers keep working.
        const newWageType = isValidWageType(emp.new_wage_type)
          ? emp.new_wage_type
          : null;
        let wageVal = null;
        let globalVal = null;
        let hourlyWageVal = null;
        let wageType = "gross";
        if (newWageType) {
          wageVal = toDecimalString(emp.wage);
          wageType = newWageType.endsWith("_net") ? "net" : "gross";
          if (newWageType.startsWith("global_")) {
            globalVal = wageVal;
          } else if (newWageType.startsWith("hourly_min_")) {
            hourlyWageVal = "-1";
          } else {
            hourlyWageVal = wageVal;
          }
        } else {
          globalVal =
            emp.global === "" || emp.global == null ? null : Number(emp.global);
          hourlyWageVal =
            emp.hourly_wage === "" || emp.hourly_wage == null
              ? null
              : Number(emp.hourly_wage);
          wageType = emp.wage_type === "net" ? "net" : "gross";
        }
        const travelVal =
          emp.travel === "" || emp.travel == null ? null : Number(emp.travel);
        const maxTravelVal =
          emp.maxTravel === "" || emp.maxTravel == null
            ? null
            : Number(emp.maxTravel);
        const phoneVal = emp.phone ? String(emp.phone).trim() || null : null;
        const companyVal = emp.company
          ? String(emp.company).trim() || null
          : null;
        const idNmbr = emp.ID_nmbr || null;
        try {
          const existingId = await resolveEmployeeId(rest, emp);
          if (existingId) {
            // On a duplicate match the caller may pass `newName` to overwrite
            // the stored name (the row is still resolved by the original name).
            const newNameVal =
              emp.newName != null && String(emp.newName).trim()
                ? String(emp.newName).trim()
                : null;
            const sets = [];
            if (newNameVal) sets.push("name = :newName");
            if (phoneVal) sets.push("phone = :phone");
            if (idNmbr) sets.push("ID_nmbr = :ID_nmbr");
            if (companyVal) sets.push("company = :company");
            if (rolesJson !== "[]") sets.push("roles = CAST(:roles AS JSON)");
            if (sets.length === 0) {
              updated += 1;
            } else {
              const [result] = await executeSql(
                `UPDATE employees SET ${sets.join(", ")} WHERE employee_id = :id`,
                {
                  id: existingId,
                  newName: newNameVal,
                  phone: phoneVal,
                  ID_nmbr: idNmbr,
                  company: companyVal,
                  roles: rolesJson,
                },
              );
              if (result && result.affectedRows >= 1) updated += 1;
            }
          } else {
            await executeSql(
              `INSERT INTO employees (rest, company, name, ID_nmbr, phone, roles, t101, \`global\`, hourly_wage, wage_type, new_wage_type, wage, travel, maxTravel, contractor)
               VALUES (:rest, :company, :name, :ID_nmbr, :phone, CAST(:roles AS JSON), :t101, :gbl, :hw, :wt, :nwt, :wage, :tr, :mtr, :ctr)`,
              {
                rest,
                company: companyVal,
                name,
                ID_nmbr: idNmbr,
                phone: phoneVal,
                roles: rolesJson,
                t101: emp.t101 ? 1 : 0,
                gbl: globalVal,
                hw: hourlyWageVal,
                wt: wageType,
                nwt: newWageType,
                wage: wageVal,
                tr: travelVal,
                mtr: maxTravelVal,
                ctr: employmentOf(emp),
              },
            );
            inserted += 1;
          }
        } catch (e) {
          errors.push({ name, issue: e.message || "upsert failed" });
        }
      }

      res.json({ inserted, updated, attempted: list.length, errors });
    } catch (err) {
      console.error("payroll/employees error:", err);
      res.status(500).json({ error: err.message || "save failed" });
    }
  });

  router.post("/wages", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      // scope=all returns every row with active+duplicate status fields
      // (used by the Employees admin page to drive filter dropdowns).
      // Default keeps the active+non-duplicate behavior expected by the
      // payroll wizard.
      const scope = String(req.body?.scope || "").trim();
      const sql =
        scope === "all"
          ? "SELECT employee_id, company, ID_nmbr, phone, name, roles, `global`, hourly_wage, wage_type, new_wage_type, wage, travel, maxTravel, contractor, active, duplicate FROM employees WHERE rest = :rest"
          : "SELECT employee_id, company, ID_nmbr, phone, name, roles, `global`, hourly_wage, wage_type, new_wage_type, wage, travel, maxTravel, contractor FROM employees WHERE rest = :rest AND active = 1 AND duplicate IS NULL";
      const [rows] = await executeSql(sql, { rest });

      // Payroll-software employee number (מס עובד) keyed by ID_nmbr. Loaded
      // separately (not joined) because employees.ID_nmbr and
      // payroll_soft_ix.ID_nmbr use different collations — same approach the
      // export route uses.
      const [keyRows] = await executeSql(
        "SELECT keyName, ID_nmbr FROM payroll_soft_ix WHERE ID_nmbr IS NOT NULL",
        {},
      );
      const empNumberByIdNmbr = new Map();
      for (const k of keyRows || []) {
        if (k.ID_nmbr != null)
          empNumberByIdNmbr.set(String(k.ID_nmbr).trim(), k.keyName);
      }
      const out = [];
      for (const r of rows || []) {
        let roles = [];
        if (r.roles) {
          try {
            roles = typeof r.roles === "string" ? JSON.parse(r.roles) : r.roles;
          } catch {
            roles = [];
          }
        }
        const asDecimalString = (v) => (v == null ? null : String(v));
        const entry = {
          employee_id: r.employee_id,
          company: r.company || null,
          ID_nmbr: r.ID_nmbr,
          // Payroll-software employee number (מס עובד), from payroll_soft_ix.
          empNumber:
            r.ID_nmbr != null
              ? (empNumberByIdNmbr.get(String(r.ID_nmbr).trim()) ?? null)
              : null,
          phone: r.phone || null,
          name: r.name,
          // Normalize legacy bare-number role wages to the compound
          // { role, new_wage_type, wage } shape so the client always sees one
          // format (old plain number → hourly_gross).
          roles: normalizeRoles(roles),
          global: asDecimalString(r.global),
          hourly_wage: asDecimalString(r.hourly_wage),
          wage_type: r.wage_type || null,
          new_wage_type: r.new_wage_type || null,
          wage: asDecimalString(r.wage),
          travel: asDecimalString(r.travel),
          maxTravel: asDecimalString(r.maxTravel),
          contractor: isContractorRow(r),
          employment: Number(r.contractor) || EMPLOYMENT.SALARIED,
        };
        if (scope === "all") {
          entry.active = r.active == null ? true : !!Number(r.active);
          entry.duplicate = r.duplicate == null ? null : Number(r.duplicate);
        }
        out.push(entry);
      }
      res.json({ employees: out });
    } catch (err) {
      console.error("payroll/wages error:", err);
      res.status(500).json({ error: err.message || "wages lookup failed" });
    }
  });

  router.post("/employees/update", async (req, res) => {
    try {
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "No employees in request body" });
      }
      let updated = 0;
      const errors = [];
      for (const emp of list) {
        const id = Number(emp.employee_id);
        if (!Number.isFinite(id)) {
          errors.push({ name: emp.name, issue: "missing employee_id" });
          continue;
        }
        // Persist roles in the compound { role, new_wage_type, wage } format,
        // upgrading any legacy bare-number entries in the process.
        const rolesJson = serializeRoles(emp.roles);
        const newWageType = isValidWageType(emp.new_wage_type)
          ? emp.new_wage_type
          : null;
        const wageVal = toDecimalString(emp.wage);
        // Derive legacy columns (global / hourly_wage / wage_type) from the
        // new compound type + wage so older readers keep working.
        let globalVal = null;
        let hourlyWageVal = null;
        let wageType = null;
        if (newWageType) {
          wageType = newWageType.endsWith("_net") ? "net" : "gross";
          if (newWageType.startsWith("global_")) {
            globalVal = wageVal;
          } else if (newWageType.startsWith("hourly_min_")) {
            hourlyWageVal = "-1";
          } else {
            hourlyWageVal = wageVal;
          }
        }
        const travelVal = toDecimalString(emp.travel);
        const maxTravelVal = toDecimalString(emp.maxTravel);
        try {
          const companyVal =
            emp.company != null ? String(emp.company).trim() || null : null;
          const [result] = await executeSql(
            `UPDATE employees
             SET company = :company,
                 roles = CAST(:roles AS JSON),
                 \`global\` = :gbl,
                 hourly_wage = :hw,
                 wage_type = :wt,
                 new_wage_type = :nwt,
                 wage = :wage,
                 travel = :tr,
                 maxTravel = :mtr,
                 contractor = :ctr
             WHERE employee_id = :id`,
            {
              id,
              company: companyVal,
              roles: rolesJson,
              gbl: globalVal,
              hw: hourlyWageVal,
              wt: wageType,
              nwt: newWageType,
              wage: wageVal,
              tr: travelVal,
              mtr: maxTravelVal,
              ctr: employmentOf(emp),
            },
          );
          if (result && result.affectedRows >= 1) updated += 1;
          else errors.push({ name: emp.name, issue: "no row updated" });
        } catch (e) {
          errors.push({ name: emp.name, issue: e.message || "update failed" });
        }
      }
      res.json({ updated, attempted: list.length, errors });
    } catch (err) {
      console.error("payroll/employees/update error:", err);
      res.status(500).json({ error: err.message || "update failed" });
    }
  });

  // The employees of a branch who worked in a month (default: this month in Israel) = appear in the Tabit clock
  // times (tabit_shifts), linked to employees like the Local Data API does (clock id → phone → name). Used by the
  // Employees page Sync dialog to show only the people who work now.
  router.post("/employees/worked-month", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      // Default: the previous and the current month. Payroll is done early in
      // the month for the month before, when the current month has few or no
      // Tabit rows yet.
      const current = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit" }).format(new Date());
      const [cy, cm] = current.split("-").map(Number);
      const previous = cm === 1 ? `${cy - 1}-12` : `${cy}-${String(cm - 1).padStart(2, "0")}`;
      const months = /^\d{4}-\d{2}$/.test(String(req.body?.month || ""))
        ? [String(req.body.month)]
        : [previous, current];
      const month = months.join(" – ");
      const { employeeResolver } = await import("./localApi.js");
      const resolve = await employeeResolver([rest]);
      const monthParams = Object.fromEntries(months.map((m, i) => [`m${i}`, m]));
      const [rows] = await executeSql(
        `SELECT DISTINCT employee_name, clock_id FROM tabit_shifts WHERE rest = :rest AND month IN (${months.map((_, i) => `:m${i}`).join(", ")})`,
        { rest, ...monthParams },
      );
      const ids = new Set();
      for (const r of rows || []) {
        const { employeeId } = resolve(rest, r.employee_name, r.clock_id);
        if (employeeId != null) ids.add(employeeId);
      }
      res.json({ month, employeeIds: [...ids], tabitNames: (rows || []).length });
    } catch (err) {
      console.error("payroll/employees/worked-month error:", err);
      res.status(500).json({ error: err.message || "worked-month failed" });
    }
  });

  router.post("/employees/duplicate-with", async (req, res) => {
    try {
      const id = Number(req.body?.employee_id);
      const dupOf = Number(req.body?.duplicate_of);
      if (!Number.isFinite(id) || !Number.isFinite(dupOf)) {
        return res
          .status(400)
          .json({ error: "missing employee_id or duplicate_of" });
      }
      if (id === dupOf) {
        return res
          .status(400)
          .json({ error: "employee cannot be a duplicate of itself" });
      }
      const [result] = await executeSql(
        "UPDATE employees SET duplicate = :dupOf WHERE employee_id = :id",
        { id, dupOf },
      );
      if (!result || result.affectedRows < 1) {
        return res.status(404).json({ error: "employee not found" });
      }
      res.json({ employee_id: id, duplicate: dupOf });
    } catch (err) {
      console.error("payroll/employees/duplicate-with error:", err);
      res
        .status(500)
        .json({ error: err.message || "mark-as-duplicate failed" });
    }
  });

  // Parse a Tabit-style employee xlsx and return the entries. No DB writes —
  // used by the wizard's "Employee data" step which attaches phones to the
  // in-memory new-employee list before commit.
  const parseEmpXlsx = upload.single("file");
  router.post("/employees/parse-phone-xlsx", (req, res) => {
    parseEmpXlsx(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res
          .status(400)
          .json({ error: uploadErr.message || "upload failed" });
      }
      try {
        const f = req.file;
        if (!f || !f.buffer) {
          return res.status(400).json({ error: "no file uploaded" });
        }
        if (!/\.xlsx$/i.test(f.originalname || "")) {
          return res.status(400).json({ error: "expected an .xlsx file" });
        }
        const { headerRow, cols, rows } = await parseEmployeeRosterXlsx(
          f.buffer,
        );
        if (!cols.phone) {
          return res.status(400).json({
            error: "no phone column found (טלפון נייד / טלפון / נייד)",
          });
        }
        // Legacy contract: phone-bearing rows with the RAW (in-sheet) names, so
        // Shifts.js name-matching against the suffixed shift sheets is unchanged.
        const entries = rows
          .filter((r) => r.phone)
          .map((r) => ({
            name: r.first_name_raw || "",
            family: r.family_name_raw || "",
            phone: r.phone,
            ID_nmbr: r.id_nmbr || null,
            clockId: r.clock_id || null,
            active: r.active,
          }));
        res.json({
          file: f.originalname,
          headerRow,
          entries,
          scannedRows: rows.length,
        });
      } catch (err) {
        console.error("payroll/employees/parse-phone-xlsx error:", err);
        res.status(500).json({ error: err.message || "parse failed" });
      }
    });
  });

  // ── Standalone shift-employee roster loader ──────────────────────────────
  // Company-keyed roster in `shift_employees`, loaded from the Tabit
  // "רשימת עובדים" export and independent of the payroll `employees` table.
  const parseRosterUpload = upload.array("file");

  const fetchRoster = async (company) => {
    const [rows] = await executeSql(
      "SELECT * FROM shift_employees WHERE company = :company ORDER BY family_name, first_name",
      { company },
    );
    return rows || [];
  };

  // Preview: parse the upload, derive the company from the selected branch, and
  // categorize every row against the existing roster (news / updates /
  // unchanged / conflicts). No DB writes.
  router.post("/shift-employees/preview", (req, res) => {
    parseRosterUpload(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res
          .status(400)
          .json({ error: uploadErr.message || "upload failed" });
      }
      try {
        const rest = String(req.body?.rest || "").trim();
        if (!rest) return res.status(400).json({ error: "missing rest" });
        const company = companyIdForBranch(rest);
        if (!company) {
          return res
            .status(400)
            .json({ error: "could not resolve company for restaurant" });
        }
        const files = (req.files || []).filter((f) => f && f.buffer);
        if (files.length === 0) {
          return res.status(400).json({ error: "no file uploaded" });
        }
        const bad = files.find((f) => !/\.xlsx$/i.test(f.originalname || ""));
        if (bad) {
          return res.status(400).json({ error: "expected .xlsx files" });
        }
        // Parse every file, then merge the rows into one combined roster so a
        // person appearing in multiple files is categorized once.
        const rowsLists = [];
        let headerRow = null;
        for (const f of files) {
          const parsed = await parseEmployeeRosterXlsx(f.buffer);
          if (headerRow == null) headerRow = parsed.headerRow;
          rowsLists.push(parsed.rows);
        }
        const rows = mergeIncomingRoster(rowsLists);
        const existing = await fetchRoster(company);
        const { news, updates, unchanged, conflicts } = categorizeRoster(
          rows,
          existing,
        );
        res.json({
          file: files.map((f) => f.originalname).join(", "),
          fileCount: files.length,
          company,
          headerRow,
          counts: {
            parsed: rows.length,
            news: news.length,
            updates: updates.length,
            unchanged,
            conflicts: conflicts.length,
          },
          news,
          updates,
          conflicts,
        });
      } catch (err) {
        console.error("payroll/shift-employees/preview error:", err);
        res.status(500).json({ error: err.message || "preview failed" });
      }
    });
  });

  // Commit: apply the resolved set. `inserts` are full roster rows to INSERT,
  // `updates` are { id, row } pairs to overwrite. The company is derived from
  // `rest` server-side and stamped on every row (clients never pick it).
  router.post("/shift-employees/commit", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      const company = companyIdForBranch(rest);
      if (!company) {
        return res
          .status(400)
          .json({ error: "could not resolve company for restaurant" });
      }
      const inserts = Array.isArray(req.body?.inserts) ? req.body.inserts : [];
      const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];

      const rowParams = (row) => ({
        company,
        rest,
        username: row.username || null,
        first_name: row.first_name || null,
        family_name: row.family_name || null,
        clock_id: row.clock_id != null ? String(row.clock_id) : null,
        phone: row.phone != null ? String(row.phone) : null,
      });

      let inserted = 0;
      let updated = 0;
      const errors = [];

      for (const row of inserts) {
        try {
          await executeSql(
            `INSERT INTO shift_employees
               (company, rest, username, first_name, family_name, clock_id, phone)
             VALUES (:company, :rest, :username, :first_name, :family_name, :clock_id, :phone)`,
            rowParams(row),
          );
          inserted += 1;
        } catch (e) {
          errors.push({
            username: row.username || row.first_name || "",
            issue: e.message || "insert failed",
          });
        }
      }

      for (const up of updates) {
        const id = Number(up && up.id);
        if (!id || !up.row) {
          errors.push({ id: up && up.id, issue: "missing id or row" });
          continue;
        }
        try {
          const [result] = await executeSql(
            `UPDATE shift_employees SET
               rest = :rest, username = :username, first_name = :first_name,
               family_name = :family_name, clock_id = :clock_id, phone = :phone
             WHERE id = :id AND company = :company`,
            { ...rowParams(up.row), id },
          );
          if (result && result.affectedRows >= 1) updated += 1;
        } catch (e) {
          errors.push({ id, issue: e.message || "update failed" });
        }
      }

      res.json({
        inserted,
        updated,
        skipped: 0,
        attempted: inserts.length + updates.length,
        errors,
      });
    } catch (err) {
      console.error("payroll/shift-employees/commit error:", err);
      res.status(500).json({ error: err.message || "commit failed" });
    }
  });

  // List the current roster for the selected branch's company (table view).
  router.post("/shift-employees/list", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      const company = companyIdForBranch(rest);
      if (!company) {
        return res
          .status(400)
          .json({ error: "could not resolve company for restaurant" });
      }
      const rows = await fetchRoster(company);
      res.json({ company, rows });
    } catch (err) {
      console.error("payroll/shift-employees/list error:", err);
      res.status(500).json({ error: err.message || "list failed" });
    }
  });

  const parseAttachPhones = upload.single("file");
  router.post("/employees/attach-phones", (req, res) => {
    parseAttachPhones(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res
          .status(400)
          .json({ error: uploadErr.message || "upload failed" });
      }
      try {
        const rest = String(req.body?.rest || "").trim();
        if (!rest) return res.status(400).json({ error: "missing rest" });
        const f = req.file;
        if (!f || !f.buffer) {
          return res.status(400).json({ error: "no file uploaded" });
        }
        if (!/\.xlsx$/i.test(f.originalname || "")) {
          return res.status(400).json({ error: "expected an .xlsx file" });
        }
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(f.buffer);
        const sheet = wb.worksheets[0];
        if (!sheet || sheet.rowCount < 2) {
          return res.status(400).json({ error: "empty workbook" });
        }

        // Matches the Tabit-style "רשימת עובדים" export: a title row at the
        // top, an empty row, then the real header row (typically row 4) with
        // columns: שם משתמש, קבוצה, פעיל, שם פרטי, שם משפחה, טלפון נייד, …
        const HEADERS = {
          username: ["שם משתמש"],
          active: ["פעיל"],
          name: ["שם פרטי", "שם מלא"],
          family: ["שם משפחה"],
          phone: ["טלפון נייד", "טלפון", "נייד", "פלאפון", "מספר טלפון"],
          id: ["מספר זהות", "תעודת זהות", 'ת"ז', "ת.ז.", "תז"],
        };
        const norm = (s) => String(s == null ? "" : s).trim();
        const cellText = (c) => {
          if (c == null) return "";
          const v = c.value;
          if (v == null) return "";
          if (typeof v === "object") {
            if (typeof v.text === "string") return v.text;
            if (v.richText) return v.richText.map((p) => p.text || "").join("");
            if (v.result != null) return String(v.result);
          }
          return String(v);
        };

        // Find the header row: first row in the top 15 that contains either
        // "שם פרטי" or "טלפון נייד" exactly.
        const scoreHeaderRow = (rowIdx) => {
          let hits = 0;
          sheet.getRow(rowIdx).eachCell({ includeEmpty: false }, (cell) => {
            const t = norm(cellText(cell));
            for (const labels of Object.values(HEADERS)) {
              if (labels.some((l) => t === l)) hits += 1;
            }
          });
          return hits;
        };
        let headerRowIdx = 1;
        let best = 0;
        for (let r = 1; r <= Math.min(sheet.rowCount, 15); r++) {
          const h = scoreHeaderRow(r);
          if (h > best) {
            best = h;
            headerRowIdx = r;
          }
        }
        const cols = {};
        sheet
          .getRow(headerRowIdx)
          .eachCell({ includeEmpty: false }, (cell, col) => {
            const t = norm(cellText(cell));
            for (const [key, labels] of Object.entries(HEADERS)) {
              if (cols[key]) continue;
              if (labels.some((l) => t === l || t.includes(l))) cols[key] = col;
            }
          });
        if (!cols.phone) {
          return res.status(400).json({
            error: "no phone column found (טלפון נייד / טלפון / נייד)",
          });
        }
        if (!cols.name && !cols.id) {
          return res.status(400).json({ error: "no name or ID column found" });
        }

        // Load this restaurant's employees once and build lookup maps.
        const [empRows] = await executeSql(
          "SELECT employee_id, name, ID_nmbr FROM employees WHERE rest = :rest AND active = 1 AND duplicate IS NULL",
          { rest },
        );
        const byId = new Map();
        const byName = new Map();
        for (const r of empRows || []) {
          if (r.ID_nmbr) byId.set(String(r.ID_nmbr).trim(), r.employee_id);
          if (r.name) byName.set(normName(r.name), r.employee_id);
        }

        // Strip non-digits from phone (Tabit exports often have spaces/dashes).
        const cleanPhone = (s) => norm(s).replace(/[^\d+]/g, "");

        let updated = 0;
        let unmatched = 0;
        let skipped = 0;
        const errors = [];
        const unmatchedNames = [];
        for (let r = headerRowIdx + 1; r <= sheet.rowCount; r++) {
          const row = sheet.getRow(r);
          // Skip rows that aren't real records — e.g. the active column says
          // anything other than "פעיל" (active). Inactive employees in Tabit
          // shouldn't have their phone written into our employees table.
          if (cols.active) {
            const a = norm(cellText(row.getCell(cols.active)));
            if (a && a !== "פעיל") {
              skipped += 1;
              continue;
            }
          }
          const phone = cleanPhone(cellText(row.getCell(cols.phone)));
          if (!phone) {
            skipped += 1;
            continue;
          }
          let employee_id = null;
          if (cols.id) {
            const idn = norm(cellText(row.getCell(cols.id)));
            if (idn && byId.has(idn)) employee_id = byId.get(idn);
          }
          if (!employee_id && (cols.name || cols.family)) {
            const first = cols.name
              ? norm(cellText(row.getCell(cols.name)))
              : "";
            const fam = cols.family
              ? norm(cellText(row.getCell(cols.family)))
              : "";
            for (const candidate of [
              `${first} ${fam}`,
              `${fam} ${first}`,
              first,
              fam,
            ]) {
              const key = normName(candidate);
              if (key && byName.has(key)) {
                employee_id = byName.get(key);
                break;
              }
            }
            if (!employee_id) {
              unmatchedNames.push(`${first} ${fam}`.trim());
            }
          }
          if (!employee_id) {
            unmatched += 1;
            continue;
          }
          try {
            const [result] = await executeSql(
              "UPDATE employees SET phone = :phone WHERE employee_id = :id",
              { id: employee_id, phone },
            );
            if (result && result.affectedRows >= 1) updated += 1;
          } catch (e) {
            errors.push({ row: r, employee_id, issue: e.message });
          }
        }

        res.json({
          file: f.originalname,
          updated,
          unmatched,
          skipped,
          unmatchedNames,
          errors,
          headerRow: headerRowIdx,
          scannedRows: sheet.rowCount - headerRowIdx,
        });
      } catch (err) {
        console.error("payroll/employees/attach-phones error:", err);
        res.status(500).json({ error: err.message || "attach failed" });
      }
    });
  });

  router.post("/micpal/list", async (req, res) => {
    try {
      // Filter the index by the restaurant's company so matching only sees
      // employees that belong to the same payroll-software company.
      const rest = String(req.body?.rest || "").trim();
      const company = rest ? micCompanyForBranch(rest) : "";
      const sql = company
        ? "SELECT keyName, name, family, ID_nmbr, company FROM payroll_soft_ix WHERE company = :company"
        : "SELECT keyName, name, family, ID_nmbr, company FROM payroll_soft_ix";
      const [rows] = await executeSql(sql, company ? { company } : {});
      res.json({ rows: rows || [], company: company || null });
    } catch (err) {
      console.error("payroll/micpal/list error:", err);
      res.status(500).json({ error: err.message || "micpal list failed" });
    }
  });

  router.post("/employees/set-id-nmbr", async (req, res) => {
    try {
      const list = Array.isArray(req.body?.updates) ? req.body.updates : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "no updates in body" });
      }
      let updated = 0;
      const errors = [];
      for (const u of list) {
        const id = Number(u.employee_id);
        const idNmbr = String(u.ID_nmbr || "").trim();
        if (!Number.isFinite(id) || !idNmbr) {
          errors.push({
            employee_id: u.employee_id,
            issue: "missing employee_id or ID_nmbr",
          });
          continue;
        }
        try {
          const [result] = await executeSql(
            "UPDATE employees SET ID_nmbr = :idNmbr WHERE employee_id = :id",
            { id, idNmbr },
          );
          if (result && result.affectedRows >= 1) updated += 1;
          else errors.push({ employee_id: id, issue: "no row updated" });
        } catch (e) {
          errors.push({ employee_id: id, issue: e.message || "update failed" });
        }
      }
      res.json({ updated, attempted: list.length, errors });
    } catch (err) {
      console.error("payroll/employees/set-id-nmbr error:", err);
      res.status(500).json({ error: err.message || "update failed" });
    }
  });

  router.post("/employees/deactivate", async (req, res) => {
    try {
      const id = Number(req.body?.employee_id);
      if (!Number.isFinite(id)) {
        return res.status(400).json({ error: "missing employee_id" });
      }
      const [result] = await executeSql(
        "UPDATE employees SET active = 0 WHERE employee_id = :id",
        { id },
      );
      if (!result || result.affectedRows < 1) {
        return res.status(404).json({ error: "employee not found" });
      }
      res.json({ employee_id: id, active: false });
    } catch (err) {
      console.error("payroll/employees/deactivate error:", err);
      res.status(500).json({ error: err.message || "deactivate failed" });
    }
  });

  // Sync the `micpal` table from a Micpal xlsx export uploaded by the
  // user via a file picker in the Employees page.
  const parseMicpalUpload = upload.single("file");
  // Shared cell readers used by both Micpal and Siklulit parsers.
  const _norm = (s) => String(s == null ? "" : s).trim();
  const _cellText = (c) => {
    if (c == null) return "";
    const v = c.value;
    if (v == null) return "";
    if (typeof v === "object") {
      if (typeof v.text === "string") return v.text;
      if (v.richText) return v.richText.map((p) => p.text || "").join("");
      if (v.result != null) return String(v.result);
    }
    return String(v);
  };

  // Micpal index file: headers in row 1, data row 2+. No per-file company.
  // Returns { items, scannedRows, skipped, company } or { error }.
  const parseMicpalSheet = (sheet) => {
    const HEADERS = {
      keyName: ["מספר עובד"],
      name: ["שם פרטי"],
      family: ["שם משפחה"],
      ID_nmbr: ["מספר זהות", "תעודת זהות", 'ת"ז', "ת.ז.", "תז"],
      passport: ["מספר דרכון", "דרכון"],
    };
    const cols = {};
    sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, colNum) => {
      const t = _norm(_cellText(cell));
      for (const [key, labels] of Object.entries(HEADERS)) {
        if (cols[key]) continue;
        if (labels.some((l) => t === l || t.includes(l))) cols[key] = colNum;
      }
    });
    if (!cols.keyName) {
      return { error: 'header "מספר עובד" not found in row 1 (Micpal format)' };
    }
    let skipped = 0;
    const items = [];
    for (let r = 2; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const keyName = _norm(_cellText(row.getCell(cols.keyName)));
      if (!keyName) {
        skipped += 1;
        continue;
      }
      // מספר זהות; treat blank OR all-zeros ("0") as missing — foreign workers
      // carry "0" here and their real number lives in מספר דרכון (passport).
      const rawId = cols.ID_nmbr
        ? _norm(_cellText(row.getCell(cols.ID_nmbr)))
        : "";
      const idNmbr = rawId && !/^0+$/.test(rawId) ? rawId : null;
      const passport = cols.passport
        ? _norm(_cellText(row.getCell(cols.passport))) || null
        : null;
      items.push([
        keyName,
        keyName,
        cols.name ? _norm(_cellText(row.getCell(cols.name))) || null : null,
        cols.family ? _norm(_cellText(row.getCell(cols.family))) || null : null,
        idNmbr || passport,
      ]);
    }
    return {
      items,
      scannedRows: sheet.rowCount - 1,
      skipped,
      company: null,
    };
  };

  // Siklulit (שיקלולית) employee index file. The metadata block and header row
  // position vary between report variants (e.g. the "עובדים חדשים" report shifts
  // everything down one row), so the marker and header row are detected
  // dynamically rather than assumed to be on fixed rows.
  // A1 reads "חברה NNN: <label>"; "שיקלולית" appears in a metadata row (5 or 6).
  // Returns { items, scannedRows, skipped, company } or { error }.
  const parseSiklulitSheet = (sheet) => {
    if (sheet.rowCount < 2) {
      return { error: "Siklulit file is too short" };
    }
    // "שיקלולית" marker may sit in any of the top metadata rows.
    let markerFound = false;
    const topRows = Math.min(sheet.rowCount, 12);
    for (let r = 1; r <= topRows && !markerFound; r++) {
      sheet.getRow(r).eachCell({ includeEmpty: false }, (cell) => {
        if (/שיקלולית/.test(_norm(_cellText(cell)))) markerFound = true;
      });
    }
    if (!markerFound) {
      return { error: 'not a Siklulit file (missing "שיקלולית" marker)' };
    }
    const a1 = _norm(_cellText(sheet.getRow(1).getCell(1)));
    const companyMatch = a1.match(/חברה\s+(\d+)/);
    const company = companyMatch ? companyMatch[1] : null;

    const HEADERS = {
      keyName: ["מספר עובד"],
      ID_nmbr: ["מספר זהות", "תעודת זהות", 'ת"ז', "ת.ז.", "תז"],
      passport: ["מספר דרכון", "דרכון"],
      family: ["שם משפחה"],
      name: ["שם פרטי"],
    };
    // Detect the header row dynamically: the first row (within the top 15) that
    // carries the "מספר עובד" header cell.
    let headerRowNum = null;
    const scanTo = Math.min(sheet.rowCount, 15);
    for (let r = 1; r <= scanTo && headerRowNum == null; r++) {
      sheet.getRow(r).eachCell({ includeEmpty: false }, (cell) => {
        if (_norm(_cellText(cell)) === "מספר עובד") headerRowNum = r;
      });
    }
    if (headerRowNum == null) {
      return {
        error: 'header "מספר עובד" not found (Siklulit format)',
      };
    }
    const cols = {};
    sheet.getRow(headerRowNum).eachCell({ includeEmpty: false }, (cell, colNum) => {
      const t = _norm(_cellText(cell));
      for (const [key, labels] of Object.entries(HEADERS)) {
        if (cols[key]) continue;
        if (labels.some((l) => t === l || t.includes(l))) cols[key] = colNum;
      }
    });
    if (!cols.keyName) {
      return {
        error: 'header "מספר עובד" not found (Siklulit format)',
      };
    }
    let skipped = 0;
    const items = [];
    for (let r = headerRowNum + 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      const keyName = _norm(_cellText(row.getCell(cols.keyName)));
      if (!keyName) {
        skipped += 1;
        continue;
      }
      // מספר זהות; treat blank OR all-zeros ("0") as missing — foreign workers
      // carry "0" here and their real number lives in מספר דרכון (passport).
      const rawId = cols.ID_nmbr
        ? _norm(_cellText(row.getCell(cols.ID_nmbr)))
        : "";
      const idNmbr = rawId && !/^0+$/.test(rawId) ? rawId : null;
      const passport = cols.passport
        ? _norm(_cellText(row.getCell(cols.passport))) || null
        : null;
      items.push([
        keyName,
        keyName,
        cols.name ? _norm(_cellText(row.getCell(cols.name))) || null : null,
        cols.family ? _norm(_cellText(row.getCell(cols.family))) || null : null,
        idNmbr || passport,
      ]);
    }
    return {
      items,
      scannedRows: sheet.rowCount - headerRowNum,
      skipped,
      company,
    };
  };

  router.post("/micpal/sync", (req, res) => {
    parseMicpalUpload(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res
          .status(400)
          .json({ error: uploadErr.message || "upload failed" });
      }
      try {
        const f = req.file;
        if (!f || !f.buffer) {
          return res.status(400).json({ error: "no file uploaded" });
        }
        if (!/\.xlsx$/i.test(f.originalname || "")) {
          return res.status(400).json({ error: "expected an .xlsx file" });
        }
        const rest = String(req.body?.rest || "").trim();
        if (!rest) {
          return res
            .status(400)
            .json({ error: "missing rest — select a restaurant first" });
        }
        const payrollSoft = payrollSoftForBranch(rest);
        if (!payrollSoft) {
          return res.status(400).json({
            error: `no payroll_soft configured for restaurant ${rest}`,
          });
        }
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(f.buffer);
        const sheet = wb.worksheets[0];
        if (!sheet || sheet.rowCount < 2) {
          return res.status(400).json({ error: "empty workbook" });
        }

        let parsed;
        if (payrollSoft === "shik") parsed = parseSiklulitSheet(sheet);
        else if (payrollSoft === "mic") parsed = parseMicpalSheet(sheet);
        else
          return res
            .status(400)
            .json({ error: `unsupported payroll_soft "${payrollSoft}"` });
        if (parsed.error) {
          return res.status(400).json({ error: parsed.error });
        }
        const { items, scannedRows, skipped, company: parsedCompany } = parsed;
        // Micpal files don't carry a company in-sheet — fall back to the
        // mic_company configured for this restaurant in shared/restaurants.json.
        const company = parsedCompany || micCompanyForBranch(rest) || null;

        // Guard against uploading the wrong file (an old export or another
        // company's): the upsert below collides on (company, keyName), so it
        // silently hands every existing employee number to whoever the file
        // lists under it. When many existing numbers would move to a
        // different ID_nmbr, stop and make the user confirm (force=1). A
        // handful of changes (e.g. "0" -> passport) is normal and passes.
        const force = String(req.body?.force || "") === "1";
        if (!force && company && items.length > 0) {
          const [existing] = await executeSql(
            "SELECT keyName, name, family, ID_nmbr FROM payroll_soft_ix WHERE company = :company",
            { company },
          );
          const byKey = new Map(
            (existing || []).map((r) => [String(r.keyName), r]),
          );
          let overlap = 0;
          const reassigned = [];
          for (const it of items) {
            const old = byKey.get(String(it[0]));
            if (!old) continue;
            overlap += 1;
            if (old.ID_nmbr && it[4] && String(old.ID_nmbr) !== String(it[4])) {
              reassigned.push({
                keyName: it[0],
                from: `${old.name || ""} ${old.family || ""}`.trim(),
                to: `${it[2] || ""} ${it[3] || ""}`.trim(),
              });
            }
          }
          if (reassigned.length > Math.max(10, overlap * 0.05)) {
            return res.status(409).json({
              needsConfirm: true,
              error: `${reassigned.length} of ${overlap} existing employee numbers would be reassigned to a different person — is this the right (current) file?`,
              reassignedCount: reassigned.length,
              overlapCount: overlap,
              samples: reassigned.slice(0, 5),
            });
          }
        }

        // One INSERT per ~2000 rows — handful of statements at most, stays
        // safely under MySQL's max_allowed_packet (default 64MB).
        let upserted = 0;
        const errors = [];
        const CHUNK = 2000;
        const pool = getDbPool();

        const [[{ cnt: countBefore }]] = await pool.query(
          "SELECT COUNT(*) AS cnt FROM payroll_soft_ix",
        );
        const [createResult] = await pool.query(
          "SHOW CREATE TABLE payroll_soft_ix",
        );
        console.log(`micpal table DDL:`, createResult[0]?.["Create Table"]);
        console.log(
          `micpal sync: ${items.length} items to upsert, ${countBefore} rows in table before`,
        );
        // Log sample items and check for duplicate keyNames
        const keySet = new Set();
        let dupCount = 0;
        for (const it of items) {
          if (keySet.has(it[0])) dupCount++;
          keySet.add(it[0]);
        }
        console.log(
          `micpal sync: unique keyNames in file: ${keySet.size}, duplicates: ${dupCount}`,
        );
        console.log(`micpal sync: first 5 items:`, items.slice(0, 5));
        console.log(`micpal sync: last 5 items:`, items.slice(-5));

        for (let i = 0; i < items.length; i += CHUNK) {
          const chunk = items.slice(i, i + CHUNK);
          const placeholders = chunk.map(() => "(?,?,?,?,?,?)").join(",");
          // Inject the file-level company into each row.
          const flat = [];
          for (const it of chunk) {
            flat.push(it[0], it[1], company, it[2], it[3], it[4]);
          }
          try {
            // Upsert collides on UNIQUE KEY uniq_company_keyName (company,
            // keyName): a re-imported employee UPDATES their row (incl. a
            // changed ID_nmbr) rather than inserting a duplicate. (The old
            // unique on (ID_nmbr, mic_nmbr, company) inserted dups whenever an
            // ID changed, e.g. "0" -> passport.)
            const [result] = await pool.query(
              `INSERT INTO payroll_soft_ix (keyName, mic_nmbr, company, name, family, ID_nmbr)
               VALUES ${placeholders} AS new_vals
               ON DUPLICATE KEY UPDATE
                 mic_nmbr = new_vals.mic_nmbr,
                 company = COALESCE(new_vals.company, payroll_soft_ix.company),
                 name = new_vals.name,
                 family = new_vals.family,
                 ID_nmbr = new_vals.ID_nmbr`,
              flat,
            );
            console.log(
              `micpal sync chunk ${i}-${i + chunk.length}: affectedRows=${result.affectedRows}, changedRows=${result.changedRows}, insertId=${result.insertId}, info=${result.info}`,
            );
            const [warnings] = await pool.query("SHOW WARNINGS");
            if (warnings.length > 0) {
              console.log(`micpal sync warnings:`, warnings);
            }
            upserted += chunk.length;
          } catch (e) {
            errors.push({
              chunkStart: i,
              chunkSize: chunk.length,
              issue: e.message || "bulk upsert failed",
            });
          }
        }

        const [[{ cnt: countAfter }]] = await pool.query(
          "SELECT COUNT(*) AS cnt FROM payroll_soft_ix",
        );
        console.log(
          `micpal sync: ${countAfter} rows in table after (was ${countBefore})`,
        );
        if (countAfter === countBefore) {
          console.log(
            "micpal sync: WARNING — row count unchanged! Checking overlap...",
          );
          const [[{ overlap }]] = await pool.query(
            `SELECT COUNT(*) AS overlap FROM payroll_soft_ix WHERE keyName IN (${items.map(() => "?").join(",")})`,
            items.map((it) => it[0]),
          );
          console.log(
            `micpal sync: ${overlap} of ${items.length} file keyNames already exist in table`,
          );
          const fileKeys = new Set(items.map((it) => it[0]));
          const [existingRows] = await pool.query(
            "SELECT keyName FROM payroll_soft_ix",
          );
          const dbKeys = new Set(existingRows.map((r) => r.keyName));
          const missingFromDb = [...fileKeys].filter((k) => !dbKeys.has(k));
          console.log(
            `micpal sync: ${missingFromDb.length} keyNames in file but NOT in table:`,
            missingFromDb,
          );
          // Check for ID_nmbr collisions among the missing keys
          const missingItems = items.filter((it) =>
            missingFromDb.includes(it[0]),
          );
          const missingIdNmbrs = missingItems.map((it) => ({
            keyName: it[0],
            name: it[2],
            family: it[3],
            ID_nmbr: it[4],
          }));
          console.log(
            `micpal sync: missing keyNames with their data:`,
            missingIdNmbrs,
          );
        }

        res.json({
          file: f.originalname,
          upserted,
          skipped,
          errors,
          scannedRows,
          payrollSoft,
          company,
        });
      } catch (err) {
        console.error("payroll/micpal/sync error:", err);
        res.status(500).json({ error: err.message || "micpal sync failed" });
      }
    });
  });

  router.post("/payrolls", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      const [rows] = await executeSql(
        `SELECT month, MAX(updated_at) AS updated_at
           FROM payroll
          WHERE rest = :rest
          GROUP BY month
          ORDER BY month DESC`,
        { rest },
      );
      const months = (rows || [])
        .map((r) => String(r.month || "").trim())
        .filter(Boolean);
      res.json({ months });
    } catch (err) {
      console.error("payroll/payrolls error:", err);
      res.status(500).json({ error: err.message || "payrolls list failed" });
    }
  });

  router.post("/payroll-load", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });

      const [rows] = await executeSql(
        `SELECT p.employee_id, p.payroll_data, p.tlush,
                e.ID_nmbr, e.name
           FROM payroll p
           JOIN employees e ON e.employee_id = p.employee_id
          WHERE p.rest = :rest AND p.month = :month`,
        { rest, month },
      );

      const employees = (rows || []).map((r) => {
        let raw = r.payroll_data;
        if (typeof raw === "string") {
          try {
            raw = JSON.parse(raw);
          } catch {
            raw = {};
          }
        }
        let tlush = r.tlush;
        if (typeof tlush === "string") {
          try {
            tlush = JSON.parse(tlush);
          } catch {
            tlush = null;
          }
        }
        const hasWrapper =
          raw && typeof raw === "object" && "payroll_data" in raw;
        const pd = hasWrapper ? raw.payroll_data || {} : raw || {};
        return {
          ID_nmbr: r.ID_nmbr,
          name: r.name,
          payroll_data: pd,
          tlush: tlush || null,
          role_extras: hasWrapper ? raw.role_extras || {} : {},
          workdays: hasWrapper ? (raw.workdays ?? null) : null,
          global: hasWrapper ? (raw.global ?? null) : null,
          netGross: hasWrapper ? (raw.netGross ?? null) : null,
          in_advance: hasWrapper ? (raw.in_advance ?? null) : null,
          real_completion: hasWrapper ? (raw.real_completion ?? null) : null,
          work_dates:
            hasWrapper && Array.isArray(raw.work_dates) ? raw.work_dates : [],
          daily_breakdown:
            hasWrapper &&
            raw.daily_breakdown &&
            typeof raw.daily_breakdown === "object"
              ? raw.daily_breakdown
              : {},
          daily_hours:
            hasWrapper && raw.daily_hours && typeof raw.daily_hours === "object"
              ? raw.daily_hours
              : {},
          notes:
            hasWrapper && Array.isArray(raw.notes) ? raw.notes : [],
        };
      });

      res.json({ rest, month, employees });
    } catch (err) {
      console.error("payroll/payroll-load error:", err);
      res.status(500).json({ error: err.message || "payroll load failed" });
    }
  });

  // A value typed in the final table → only that field of payroll_data of the saved row(s) of this person and
  // month: מפרעה (in_advance, empty → 0) and השלמה אמיתית (real_completion, empty → null = the calculated value).
  // Body { rest, month, name, ID_nmbr, <field> }. The person: the employees record by name (the name the
  // table shows), else by ID number; all of the month's rows with that ID number are set (a person renamed in
  // Tabit can have a row under each name). { updated: 0 } = the month is not saved for this person yet — the
  // value is saved with the payroll.
  const savePayrollField = (field, emptyValue) => async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const name = String(req.body?.name || "").trim();
      const idNmbr = String(req.body?.ID_nmbr || "").trim();
      const raw = req.body?.[field];
      const value = raw === "" || raw == null ? emptyValue : Number(raw);
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });
      if (!name && !idNmbr) return res.status(400).json({ error: "missing name" });
      if (value != null && !Number.isFinite(value)) return res.status(400).json({ error: `${field} must be a number` });

      let emp = null;
      if (name) {
        const [rows] = await executeSql(
          "SELECT employee_id, ID_nmbr FROM employees WHERE rest = :rest AND name = :name LIMIT 1",
          { rest, name },
        );
        emp = rows?.[0] || null;
      }
      if (!emp && idNmbr) {
        const [rows] = await executeSql(
          "SELECT employee_id, ID_nmbr FROM employees WHERE rest = :rest AND ID_nmbr = :id LIMIT 1",
          { rest, id: idNmbr },
        );
        emp = rows?.[0] || null;
      }
      if (!emp) return res.json({ updated: 0 });

      const personId = String(emp.ID_nmbr || "").trim();
      // Only rows in the wrapped format ({ payroll_data, …, in_advance }) — see /payroll-load.
      const [r] = await executeSql(
        `UPDATE payroll p
            SET p.payroll_data = JSON_SET(p.payroll_data, '$.${field}', :value)
          WHERE p.rest = :rest AND p.month = :month
            AND JSON_CONTAINS_PATH(p.payroll_data, 'one', '$.payroll_data')
            AND (p.employee_id = :employee_id
                 OR (:personId <> '' AND p.employee_id IN
                     (SELECT e.employee_id FROM employees e WHERE e.rest = :rest AND e.ID_nmbr = :personId)))`,
        { rest, month, value, employee_id: emp.employee_id, personId },
      );
      res.json({ updated: r?.affectedRows || 0, [field]: value });
    } catch (err) {
      console.error(`payroll/${field} save error:`, err);
      res.status(500).json({ error: err.message || "save failed" });
    }
  };
  router.post("/payroll-advance", savePayrollField("in_advance", 0));
  router.post("/payroll-real-completion", savePayrollField("real_completion", null));

  // השלמה אמיתית calculated from the month's stored Tabit reports (realCompletion.js), per Tabit name:
  // Body { rest, month } → { available, byName: { name: { creditTip, completion, total, tipHours, tips,
  // noWageHours } } }. available false = no Tabit report for the month.
  router.post("/real-completion", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      if (!rest || !MONTH_RE.test(month))
        return res.status(400).json({ error: "rest and month (YYYY-MM) are required" });
      const [rows] = await executeSql(
        "SELECT app_id, report FROM tabit_shift_reports WHERE rest = :rest AND month = :month ORDER BY app_id",
        { rest, month },
      );
      if (!rows || rows.length === 0) return res.json({ available: false, byName: {} });
      const reports = rows.map((r) => ({ app: r.app_id, report: JSON.parse(r.report) }));
      const empByName = await loadEmpByName(rest);
      const MIN = Number(process.env.MIN_HOURLY_WAGE) || 35.4;
      const wageFor = (name, role) => {
        const e = empByName.get(String(name || "").trim());
        if (!e) return null;
        const re = e.rolesByName?.[role];
        // a global (monthly) wage is not an hourly target
        const type = (re && re.new_wage_type) || e.new_wage_type || "";
        if (type.startsWith("global_")) return null;
        const raw = re && re.wage != null && re.wage !== "" ? Number(re.wage) : e.wage != null ? Number(e.wage) : null;
        if (raw == null || !Number.isFinite(raw)) return null;
        return raw === -1 ? MIN : raw;
      };
      const byName = Object.fromEntries(realCompletionFromReports(reports, month, wageFor));
      res.json({ available: true, byName });
    } catch (err) {
      if (err.code === "ER_NO_SUCH_TABLE") return res.json({ available: false, byName: {} });
      console.error("payroll/real-completion error:", err);
      res.status(500).json({ error: err.message || "real completion failed" });
    }
  });

  router.post("/payroll-data", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });
      if (list.length === 0)
        return res.status(400).json({ error: "No employees in request body" });

      let inserted = 0;
      const errors = [];
      const unresolved = [];
      for (const emp of list) {
        const employee_id = await resolveEmployeeId(rest, emp);
        if (!employee_id) {
          unresolved.push({
            name: emp.name,
            ID_nmbr: emp.ID_nmbr,
          });
          continue;
        }
        const wrapped = {
          payroll_data: emp.payroll_data || {},
          role_extras: emp.role_extras || {},
          workdays: emp.workdays ?? null,
          global: emp.global ?? null,
          netGross: emp.netGross ?? null,
          // מפרעה — manual/script-filled advance, persisted on the payroll row.
          in_advance: emp.in_advance ?? null,
          // השלמה אמיתית typed by hand; null = the value calculated from Tabit (/real-completion).
          real_completion: emp.real_completion ?? null,
          work_dates: Array.isArray(emp.work_dates) ? emp.work_dates : [],
          daily_breakdown:
            emp.daily_breakdown && typeof emp.daily_breakdown === "object"
              ? emp.daily_breakdown
              : {},
          daily_hours:
            emp.daily_hours && typeof emp.daily_hours === "object"
              ? emp.daily_hours
              : {},
          notes: Array.isArray(emp.notes) ? emp.notes : [],
        };
        const payrollJson = JSON.stringify(wrapped);
        try {
          await executeSql(
            `INSERT INTO payroll (rest, month, employee_id, payroll_data)
             VALUES (:rest, :month, :employee_id, CAST(:payroll AS JSON))
             ON DUPLICATE KEY UPDATE
               payroll_data = CAST(:payroll AS JSON)`,
            {
              rest,
              month,
              employee_id,
              payroll: payrollJson,
            },
          );
          inserted += 1;
        } catch (e) {
          errors.push({
            name: emp.name,
            employee_id,
            issue: e.message || "insert failed",
          });
        }
      }

      res.json({
        inserted,
        attempted: list.length,
        unresolved,
        errors,
        rest,
        month,
      });
    } catch (err) {
      console.error("payroll/payroll-data error:", err);
      res.status(500).json({ error: err.message || "save failed" });
    }
  });

  // Compute the tlush (converted payroll-soft data) per employee + the
  // unexportable classification, WITHOUT writing anything. Drives the in-memory
  // tlush / unexportable views in the final table.
  router.post("/tlush-preview", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      const incompleteSet = new Set(
        (Array.isArray(req.body?.incompleteNames)
          ? req.body.incompleteNames
          : []
        ).map((n) => String(n || "").trim()),
      );
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });

      const { ctx, payrollSoft } = await loadExportCtx(rest, month);
      const workMonth = Number(month.split("-")[1]);
      const employees = list
        .map((emp) =>
          classifyForExport(emp, ctx, payrollSoft, workMonth, incompleteSet),
        )
        .filter((c) => !c.dummy)
        .map((c) => ({
          name: c.name,
          ID_nmbr: c.ID_nmbr,
          employeeNumber: c.employeeNumber,
          exportable: c.exportable,
          reasons: c.reasons,
          components: c.tlush ? c.tlush.components : [],
          // Multiple hourly rates were split for display, but Micpal's real
          // export merges them back into one rate — see tlush.js.
          mixedRates: !!(c.tlush && c.tlush.mixedRates),
          // Rate groups beyond the 2 supported slots — excluded from pay
          // here, reported so the office can handle them manually.
          excludedRateGroups: (c.tlush && c.tlush.excludedRateGroups) || [],
          // Gross pay from hourly-min (tip-based) roles at their real
          // effective rate (national minimum + bonus top-up) — shown next to
          // the total gross in the תלוש view.
          hourlyMinGross: (c.tlush && c.tlush.hourlyMinGross) || 0,
        }));
      res.json({ payrollSoft, employees });
    } catch (err) {
      console.error("payroll/tlush-preview error:", err);
      res.status(500).json({ error: err.message || "tlush preview failed" });
    }
  });

  // Unified Save + Export: persist payroll_data (+ the computed tlush for
  // exportable employees) and render the xlsx FROM the stored tlush (the tlush
  // is the source of truth for the export file).
  router.post("/save-export", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      const incompleteSet = new Set(
        (Array.isArray(req.body?.incompleteNames)
          ? req.body.incompleteNames
          : []
        ).map((n) => String(n || "").trim()),
      );
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });
      if (list.length === 0)
        return res.status(400).json({ error: "No employees in request body" });

      const { ctx, payrollSoft } = await loadExportCtx(rest, month);
      const workMonth = Number(month.split("-")[1]);

      const classified = list
        .map((emp) =>
          classifyForExport(emp, ctx, payrollSoft, workMonth, incompleteSet),
        )
        // Drop "דמה" placeholders entirely (not saved, exported, or reported).
        .filter((c) => !c.dummy);

      // Persist payroll_data (+ tlush for exportable) per employee.
      let saved = 0;
      const errors = [];
      const unresolved = [];
      for (const c of classified) {
        const employee_id = await resolveEmployeeId(rest, c.emp);
        if (!employee_id) {
          unresolved.push({ name: c.emp.name, ID_nmbr: c.emp.ID_nmbr });
          continue;
        }
        const wrapped = {
          payroll_data: c.emp.payroll_data || {},
          role_extras: c.emp.role_extras || {},
          workdays: c.emp.workdays ?? null,
          global: c.emp.global ?? null,
          netGross: c.emp.netGross ?? null,
          in_advance: c.emp.in_advance ?? null,
          real_completion: c.emp.real_completion ?? null,
          work_dates: Array.isArray(c.emp.work_dates) ? c.emp.work_dates : [],
          daily_breakdown:
            c.emp.daily_breakdown && typeof c.emp.daily_breakdown === "object"
              ? c.emp.daily_breakdown
              : {},
          daily_hours:
            c.emp.daily_hours && typeof c.emp.daily_hours === "object"
              ? c.emp.daily_hours
              : {},
          notes: Array.isArray(c.emp.notes) ? c.emp.notes : [],
        };
        const payrollJson = JSON.stringify(wrapped);
        const tlushJson = c.tlush ? JSON.stringify(c.tlush) : null;
        try {
          await executeSql(
            `INSERT INTO payroll (rest, month, employee_id, payroll_data, tlush)
             VALUES (:rest, :month, :employee_id, CAST(:payroll AS JSON), CAST(:tlush AS JSON))
             ON DUPLICATE KEY UPDATE
               payroll_data = CAST(:payroll AS JSON),
               tlush = CAST(:tlush AS JSON)`,
            { rest, month, employee_id, payroll: payrollJson, tlush: tlushJson },
          );
          saved += 1;
        } catch (e) {
          errors.push({ name: c.emp.name, issue: e.message || "save failed" });
        }
      }

      // Save only (the Save button) → no file. The file comes from /export-file.
      const file = req.body?.noFile
        ? { exported: 0, alerts: [], excludedRates: [] }
        : await renderImportFile(classified, {
            rest,
            month,
            restLabel: req.body?.restLabel,
            company: req.body?.company,
            payrollSoft,
          });

      const unexportable = classified
        .filter((c) => !c.exportable)
        .map((c) => ({
          name: c.name,
          ID_nmbr: c.ID_nmbr,
          reasons: c.reasons,
        }));

      res.json({
        saved,
        // Aliases + context so the shared "Saved payroll for X of Y" success
        // box (built for /payroll-data) renders correctly for save-export too.
        inserted: saved,
        rest,
        month,
        attempted: list.length,
        unresolved,
        errors,
        payrollSoft,
        filename: file.filename,
        xlsxBase64: file.buf ? Buffer.from(file.buf).toString("base64") : null,
        exported: file.exported,
        unexportable,
        alerts: file.alerts,
        excludedRates: file.excludedRates,
      });
    } catch (err) {
      console.error("payroll/save-export error:", err);
      res.status(500).json({ error: err.message || "save+export failed" });
    }
  });

  // The Micpal / Shiklulit import file of the payroll on screen, without
  // saving it (the Export dialog). Same file as /save-export renders.
  // employeeNumbers: only these מס' עובד; empty → everyone exportable.
  router.post("/export-file", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      const incompleteSet = new Set(
        (Array.isArray(req.body?.incompleteNames)
          ? req.body.incompleteNames
          : []
        ).map((n) => String(n || "").trim()),
      );
      const numbers = new Set(
        (Array.isArray(req.body?.employeeNumbers) ? req.body.employeeNumbers : [])
          .map((n) => String(n ?? "").trim())
          .filter(Boolean),
      );
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });
      if (list.length === 0)
        return res.status(400).json({ error: "No employees in request body" });

      const { ctx, payrollSoft } = await loadExportCtx(rest, month);
      const workMonth = Number(month.split("-")[1]);
      let classified = list
        .map((emp) =>
          classifyForExport(emp, ctx, payrollSoft, workMonth, incompleteSet),
        )
        .filter((c) => !c.dummy);
      if (numbers.size > 0) {
        classified = classified.filter(
          (c) =>
            c.exportable &&
            c.tlush &&
            numbers.has(String(c.tlush.employeeNumber ?? "").trim()),
        );
        if (classified.length === 0)
          return res
            .status(400)
            .json({ error: "no employees match those numbers" });
      }
      const file = await renderImportFile(classified, {
        rest,
        month,
        restLabel: req.body?.restLabel,
        company: req.body?.company,
        payrollSoft,
      });
      res.json({
        rest,
        month,
        payrollSoft,
        filename: file.filename,
        xlsxBase64: Buffer.from(file.buf).toString("base64"),
        exported: file.exported,
        unexportable: classified
          .filter((c) => !c.exportable)
          .map((c) => ({ name: c.name, ID_nmbr: c.ID_nmbr, reasons: c.reasons })),
        alerts: file.alerts,
        excludedRates: file.excludedRates,
      });
    } catch (err) {
      console.error("payroll/export-file error:", err);
      res.status(500).json({ error: err.message || "export failed" });
    }
  });

  router.post("/labor-cost-summary", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      if (!rest) return res.status(400).json({ error: "missing rest" });
      if (!/^\d{4}-\d{2}$/.test(month))
        return res.status(400).json({ error: "month must be YYYY-MM" });

      const [rows] = await executeSql(
        `SELECT DATE(ts) AS date,
                SUM(COALESCE(total, 0))      AS total,
                MAX(labor_cost)              AS labor_cost
           FROM allegro.bcom_cash
          WHERE branchId = :rest
            AND DATE(ts) >= :start
            AND DATE(ts) <  :next
          GROUP BY DATE(ts)
          ORDER BY DATE(ts)`,
        {
          rest,
          start: `${month}-01`,
          next: (() => {
            const [y, m] = month.split("-").map((n) => parseInt(n, 10));
            const ny = m === 12 ? y + 1 : y;
            const nm = m === 12 ? 1 : m + 1;
            return `${ny}-${String(nm).padStart(2, "0")}-01`;
          })(),
        },
      );

      const items = (rows || []).map((r) => {
        const d =
          r.date instanceof Date
            ? r.date.toISOString().slice(0, 10)
            : String(r.date);
        const total = Number(r.total) || 0;
        const labor_cost = r.labor_cost == null ? null : Number(r.labor_cost);
        const percentage =
          labor_cost != null && total > 0
            ? Math.round((labor_cost / total) * 10000) / 100
            : null;
        return { date: d, total, labor_cost, percentage };
      });

      const totals = items.reduce(
        (acc, it) => {
          acc.total += it.total || 0;
          if (it.labor_cost != null) acc.labor_cost += it.labor_cost;
          return acc;
        },
        { total: 0, labor_cost: 0 },
      );
      totals.percentage =
        totals.total > 0
          ? Math.round((totals.labor_cost / totals.total) * 10000) / 100
          : null;

      res.json({ rest, month, items, totals });
    } catch (err) {
      console.error("payroll/labor-cost-summary error:", err);
      res
        .status(500)
        .json({ error: err.message || "labor cost summary failed" });
    }
  });

  router.post("/labor-cost", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      if (!rest) return res.status(400).json({ error: "missing rest" });
      console.log(`payroll/labor-cost: rest=${rest} items=${items.length}`);

      let updated = 0;
      const errors = [];
      for (const it of items) {
        const date = String(it?.date || "").trim();
        const cost = Number(it?.labor_cost);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          errors.push({ date, issue: "invalid date" });
          continue;
        }
        if (!Number.isFinite(cost)) {
          errors.push({ date, issue: "invalid labor_cost" });
          continue;
        }
        try {
          const [result] = await executeSql(
            `UPDATE allegro.bcom_cash
                SET labor_cost = :cost
              WHERE branchId = :rest
                AND DATE(ts) = :date`,
            { rest, date, cost },
          );
          updated += (result && result.affectedRows) || 0;
        } catch (e) {
          errors.push({ date, issue: e.message || "update failed" });
        }
      }
      res.json({ rest, updated, attempted: items.length, errors });
    } catch (err) {
      console.error("payroll/labor-cost error:", err);
      res.status(500).json({ error: err.message || "labor cost save failed" });
    }
  });

  router.post("/export-xlsx", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      const restLabel = String(req.body?.restLabel || rest);
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "No employees in body" });
      }
      const flagged = new Set(
        (Array.isArray(req.body?.flaggedEmployees)
          ? req.body.flaggedEmployees
          : []
        )
          .map((s) => String(s || "").trim())
          .filter(Boolean),
      );
      const isFlagged = (emp) => flagged.has(String(emp.name || "").trim());

      const wb = new ExcelJS.Workbook();
      wb.creator = "allegro-payroll";
      wb.created = new Date();
      const ws = wb.addWorksheet("Payroll_Summary", {
        views: [{ state: "frozen", ySplit: 1, rightToLeft: true }],
      });
      ws.columns = [
        { header: "שם", key: "name", width: 22 },
        { header: "תפקיד", key: "role", width: 14 },
        { header: "שכר שעתי", key: "rate", width: 12 },
        { header: "ימי עבודה", key: "workdays", width: 10 },
        { header: "שעות 100%", key: "h100", width: 12 },
        { header: "שעות 125%", key: "h125", width: 12 },
        { header: "שעות 150%", key: "h150", width: 12 },
        { header: "נטו/ברוטו", key: "netGross", width: 12 },
        { header: "טיפ", key: "tip", width: 12 },
        { header: "השלמה", key: "completion", width: 12 },
        { header: "השלמה ידני", key: "manualCompletion", width: 12 },
        { header: "נסיעות", key: "travel", width: 12 },
        { header: "עובד גלובאלי", key: "global", width: 14 },
        { header: 'סה"כ', key: "total", width: 14 },
      ];
      ws.getRow(1).font = { bold: true };

      // Formula mirrors the frontend rule:
      //   • If tip (J) or completion (K) is present > 0, the row total IS
      //     tip + completion (they REPLACE the hourly calc).
      //   • Otherwise the row total is the hourly calc:
      //     (F + G*1.25 + H*1.5) * D
      // Manual completion (L) and travel (M) are displayed but never summed.
      const totalFormula = (r) =>
        `IFERROR(IF(OR(IFERROR(I${r},0)>0,IFERROR(J${r},0)>0),` +
        `IF(ISNUMBER(I${r}),I${r},0)+IF(ISNUMBER(J${r}),J${r},0),` +
        `(IF(ISNUMBER(E${r}),E${r},0)+IF(ISNUMBER(F${r}),F${r},0)*1.25+IF(ISNUMBER(G${r}),G${r},0)*1.5)*IF(ISNUMBER(C${r}),C${r},0)),0)`;

      const MIN_HOURLY_WAGE = Number(process.env.MIN_HOURLY_WAGE) || 35.4;
      const wageTypeLabel = (t) =>
        t === "gross" ? "ברוטו" : t === "net" ? "נטו" : "";
      const resolveWage = (emp, role) => {
        const wages = emp.wages || {};
        let w = wages[role];
        if (w == null) w = emp.hourly_wage;
        if (w == null) return null;
        if (Number(w) === -1) return MIN_HOURLY_WAGE;
        return Number(w);
      };

      let nextRow = 2;
      let grandTotal = 0;
      for (const emp of list) {
        const payroll = emp.payroll_data || {};
        const extras = emp.role_extras || {};
        const roleEntries = Object.entries(payroll);
        const globalAmount =
          emp.global_amount != null && Number(emp.global_amount) > 0
            ? Number(emp.global_amount)
            : null;
        const empWageType = emp.wage_type || null;
        const empTravel = emp.travel != null ? Number(emp.travel) : null;
        const empFlagged = isFlagged(emp);

        const roleRows = roleEntries.map(([role, payload]) => {
          const hours = (payload && payload.hours) || [];
          const wage = resolveWage(emp, role);
          const tip = Number((payload && payload.tip) || 0);
          const completion = Number((payload && payload.completion) || 0);
          const h100 = Number(hours[0] || 0);
          const h125 = Number(hours[1] || 0);
          const h150 = Number(hours[2] || 0);

          const hasTipOrCompletion = tip !== 0 || completion !== 0;
          let computed = null;
          let missing = false;
          if (globalAmount != null) {
            computed = null; // global handled at employee level
          } else if (hasTipOrCompletion) {
            // tip + completion REPLACE the hourly calc.
            computed = tip + completion;
          } else if (wage == null) {
            computed = null;
            missing = true;
          } else {
            computed = (h100 + h125 * 1.25 + h150 * 1.5) * wage;
          }

          return {
            role,
            h100: h100 || null,
            h125: h125 || null,
            h150: h150 || null,
            wage,
            tip: tip || null,
            completion: completion || null,
            manualCompletion:
              Number((extras[role] && extras[role].manualCompletion) || 0) ||
              null,
            travel: Number((extras[role] && extras[role].travel) || 0) || null,
            computedTotal: computed,
            missing,
          };
        });

        if (globalAmount != null && roleRows.length > 0) {
          roleRows[0].computedTotal = globalAmount;
        }

        const blockRows = [...roleRows];
        if (roleRows.length > 1 && globalAmount == null) {
          const sum = (k) =>
            roleRows.reduce((s, r) => s + (Number(r[k]) || 0), 0) || null;
          blockRows.push({
            role: 'סה"כ',
            h100: sum("h100"),
            h125: sum("h125"),
            h150: sum("h150"),
            wage: null,
            tip: sum("tip"),
            completion: sum("completion"),
            manualCompletion: sum("manualCompletion"),
            travel: sum("travel"),
            computedTotal: roleRows.reduce(
              (s, r) => s + (Number(r.computedTotal) || 0),
              0,
            ),
            isTotal: true,
          });
        }

        if (blockRows.length === 0) {
          blockRows.push({
            role: "",
            h100: null,
            h125: null,
            h150: null,
            wage: null,
            tip: null,
            completion: null,
            manualCompletion: null,
            travel: null,
            computedTotal: globalAmount,
          });
        }

        blockRows.forEach((r, idx) => {
          const rowNum = nextRow++;
          const isFirst = idx === 0;

          // Total cell strategy:
          //   • global salary or missing wage → fixed numeric (or blank)
          //   • normal row → live formula (so editing wage/hours updates total)
          //   • per-employee total row → fixed numeric (sum of role totals)
          let totalCell;
          if (r.isTotal) {
            totalCell = r.computedTotal;
          } else if (globalAmount != null) {
            totalCell = isFirst ? globalAmount : null;
          } else if (r.missing) {
            totalCell = null;
          } else {
            totalCell = { formula: totalFormula(rowNum) };
          }

          const added = ws.addRow({
            name: isFirst ? emp.name || "" : "",
            role: r.role || "",
            rate: r.wage,
            workdays: isFirst ? (emp.workdays ?? null) : null,
            h100: r.h100,
            h125: r.h125,
            h150: r.h150,
            netGross: isFirst ? wageTypeLabel(empWageType) : "",
            tip: r.tip,
            completion: r.completion,
            manualCompletion: r.manualCompletion,
            travel: isFirst && empTravel != null ? empTravel : r.travel,
            global: isFirst && emp.global ? "כן" : "",
            total: totalCell,
          });

          if (r.isTotal) {
            added.font = { bold: true };
            added.eachCell((cell) => {
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFE6E6E6" },
              };
            });
          }
          if (r.missing) {
            // Light yellow to flag rows with missing wage and no global.
            added.eachCell((cell) => {
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFFFF3CD" },
              };
            });
          }
          if (empFlagged) {
            added.eachCell((cell) => {
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFFFCDD2" },
              };
            });
          }

          // Accumulate grand total from per-role rows only (avoids double
          // counting the per-employee subtotal row).
          if (!r.isTotal && typeof r.computedTotal === "number") {
            grandTotal += r.computedTotal;
          }
        });
      }

      // Final grand-total row.
      const grandRowNum = nextRow++;
      const grandRow = ws.addRow({
        name: 'סה"כ כללי',
        total: grandTotal,
      });
      grandRow.font = { bold: true, size: 12 };
      grandRow.eachCell((cell) => {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFD0E8FF" },
        };
      });
      ws.mergeCells(`A${grandRowNum}:N${grandRowNum}`);

      ws.getColumn("E").numFmt = "0";
      ["F", "G", "H"].forEach((c) => (ws.getColumn(c).numFmt = "0.00"));
      ["D", "J", "K", "L", "M", "O"].forEach(
        (c) => (ws.getColumn(c).numFmt = "#,##0.00"),
      );

      const buf = await wb.xlsx.writeBuffer();
      const safeRest = restLabel.replace(/[^\w֐-׿.-]+/g, "_");
      const filename = `payroll_summary_${safeRest || rest || "rest"}_${month || "month"}.xlsx`;
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${encodeURIComponent(filename)}"`,
      );
      res.send(Buffer.from(buf));
    } catch (err) {
      console.error("payroll/export-xlsx error:", err);
      res.status(500).json({ error: err.message || "export failed" });
    }
  });

  router.post("/export-micpal", async (req, res) => {
    try {
      const rest = String(req.body?.rest || "").trim();
      const month = String(req.body?.month || "").trim();
      // A2 in the Micpal xlsx is the mic_company code, looked up by branch id
      // from shared/restaurants.json. Falls back to the optional body field.
      const company =
        micCompanyForBranch(rest) || String(req.body?.company || "").trim();
      const restLabel = String(req.body?.restLabel || rest);
      // Standard working days/hours for this branch+month from
      // shared/restaurants.json. תקן שעות = 8 × תקן ימים.
      const stdDays = workingDaysFor(month);
      const stdHours = workingHoursFor(month);
      const list = Array.isArray(req.body?.employees) ? req.body.employees : [];
      if (list.length === 0) {
        return res.status(400).json({ error: "No employees in body" });
      }

      // Load employee records from DB (ID_nmbr, travel, maxTravel, per-role
      // wages, contractor flag)
      const [empRows] = await executeSql(
        "SELECT name, ID_nmbr, travel, maxTravel, hourly_wage, wage_type, new_wage_type, wage, roles, contractor FROM employees WHERE rest = :rest AND active = 1 AND duplicate IS NULL",
        { rest },
      );
      const empByName = new Map();
      for (const e of empRows || []) {
        if (!e.name) continue;
        // Parse + normalize the per-role wages into a { role: { new_wage_type,
        // wage } } map so buildExportRow can resolve each role's own rate.
        let roles = [];
        if (e.roles) {
          try {
            roles = typeof e.roles === "string" ? JSON.parse(e.roles) : e.roles;
          } catch {
            roles = [];
          }
        }
        const rolesByName = {};
        for (const r of normalizeRoles(roles)) {
          if (r && r.role) rolesByName[String(r.role).trim()] = r;
        }
        e.rolesByName = rolesByName;
        empByName.set(String(e.name).trim(), e);
      }

      // Load micpal keyName mapping by ID_nmbr
      const [micpalRows] = await executeSql(
        "SELECT keyName, ID_nmbr FROM payroll_soft_ix WHERE ID_nmbr IS NOT NULL",
        {},
      );
      const micpalByIdNmbr = new Map();
      for (const m of micpalRows || []) {
        if (m.ID_nmbr) micpalByIdNmbr.set(String(m.ID_nmbr).trim(), m.keyName);
      }

      const [y, m] = month.split("-");
      const monthInt = m ? String(Number(m)) : "";
      const ctx = {
        empByName,
        micpalByIdNmbr,
        stdDays,
        stdHours,
        minHourlyWage: Number(process.env.MIN_HOURLY_WAGE) || 35.4,
      };
      const employees = list.map((emp) => buildExportRow(emp, ctx));

      // Split: קבלן (contractor) employees are skipped entirely; rows missing a
      // payroll-soft employee number (מס עובד) are reported back to the UI
      // instead of being written to the xlsx.
      const exportable = [];
      const missing = [];
      const skippedContractors = [];
      for (const row of employees) {
        // "דמה" placeholders (number 9999) are dropped entirely.
        if (isDummyKeyName(row.keyName)) continue;
        if (row.contractor) {
          skippedContractors.push({
            name: row.name || "",
            ID_nmbr: row.ID_nmbr || "",
          });
        } else if (!row.keyName) {
          missing.push({ name: row.name || "", ID_nmbr: row.ID_nmbr || "" });
        } else {
          exportable.push(row);
        }
      }

      // Dispatch by the restaurant's payroll software.
      const payrollSoft = payrollSoftForBranch(rest) || "mic";
      const safeRest = restLabel.replace(/[^\w֐-׿.-]+/g, "_");
      let buf;
      let filename;
      if (payrollSoft === "shik") {
        const shikRows = exportable.map((r) => ({
          ...r,
          employeeNumber: Number(r.keyName),
        }));
        const xl = new ShikImportXL({ year: y || "", month: monthInt });
        buf = await xl.generate(shikRows);
        filename = `siklulit_import_${safeRest}_${month || "month"}.xlsx`;
      } else {
        const xl = new MicpImportXL({
          company,
          year: y || "",
          month: monthInt,
        });
        buf = await xl.generate(exportable);
        filename = `micpal_import_${safeRest}_${month || "month"}.xlsx`;
      }
      res.json({
        filename,
        xlsxBase64: Buffer.from(buf).toString("base64"),
        payrollSoft,
        missing,
        skippedContractors,
        exported: exportable.length,
      });
    } catch (err) {
      console.error("payroll/export-micpal error:", err);
      res.status(500).json({ error: err.message || "micpal export failed" });
    }
  });

  // Raw תלוש-view export: dumps exactly the employee/component rows the
  // client is currently showing (already filtered/sorted client-side) into
  // a plain xlsx — name/מס' עובד shown once per employee, a computed
  // התשלום (quantity × rate) column, and סה"כ נטו / סה"כ ברוטו subtotal
  // rows per employee (each only when that employee has a matching
  // component), mirroring the on-screen תלוש view.

  router.post("/export-tlush-xlsx", async (req, res) => {
    try {
      const employees = Array.isArray(req.body?.employees)
        ? req.body.employees
        : [];
      if (employees.length === 0) {
        return res.status(400).json({ error: "No employees to export" });
      }
      const month = String(req.body?.month || "").trim();
      const restLabel = String(req.body?.restaurant || "").trim();

      // Two pages: employees with a micpal number (ready for the real
      // Micpal/Shiklulit import) and employees without one (still need a
      // number assigned before they can be imported, but their pay is
      // computed here so the office can process them manually).
      const withNumber = employees.filter(
        (e) => e.employeeNumber != null && String(e.employeeNumber).trim() !== "",
      );
      const withoutNumber = employees.filter(
        (e) => e.employeeNumber == null || String(e.employeeNumber).trim() === "",
      );

      const wb = new ExcelJS.Workbook();
      fillTlushSheet(wb.addWorksheet("עם מספר מיקפל"), withNumber);
      fillTlushSheet(wb.addWorksheet("ללא מספר מיקפל"), withoutNumber);

      const buf = await wb.xlsx.writeBuffer();
      const safeRest = restLabel.replace(/[^\w֐-׿.-]+/g, "_");
      const filename = `tlush_${safeRest || "export"}_${month || "month"}.xlsx`;
      res.json({ filename, xlsxBase64: Buffer.from(buf).toString("base64") });
    } catch (err) {
      console.error("payroll/export-tlush-xlsx error:", err);
      res.status(500).json({ error: err.message || "tlush export failed" });
    }
  });

  return router;
};

export { Router };
