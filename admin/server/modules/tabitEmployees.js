// New employees from Tabit Shift → the admin's `employees` table, automatically (owner 2027-01-02: "add a new employee to the
// employee table automatically when Tabit is updated" — when: the daily 06:30 job; who: only people who PUNCHED; no schema
// change; a deactivated employee active in Tabit again is made active again).
//
// The step runs inside syncTabitShiftEmployees (payroll.js) per branch, after the phones: the stored reports of the job's
// months say who punched (the report name is the exact name the payroll keys by); Tabit's ACTIVE employee list says who is
// still employed and gives the phone; the branch's `employees` rows (active, inactive, duplicate) are matched by the
// normalized name (the report name, "first family", "family first"), and by the phone digits only when no name matches:
//   no match → INSERT the wizard's row (no wage, no ID number, roles [], t101 0, contractor 0, active 1)
//   one inactive match (not a duplicate row) → UPDATE active = 1 (reported)
//   one other match → nothing; several matches / two Tabit people with one name → a conflict, nothing written, reported
// A cap of MAX_ADDS_PER_RUN inserts per branch per run (above it nothing is written); TABIT_EMPLOYEE_ADD=0 turns the step off.
// Every run (not a dry run) writes a file_uploads row kind TABIT_EMPLOYEES with the names — the Upload history and Joya's
// System page show it. Pure parts (punchedPeople, planEmployeeAdds) are tested in scripts/test_tabit_employee_add.js.

import { createHash } from "node:crypto";
import { executeSql } from "../sources/dbpool.js";

// Normalize a name for comparison: strip Hebrew geresh, bidi/zero-width
// control characters, apostrophe-family glyphs, then NFC-normalize, trim,
// and collapse whitespace.  Mirrors the client-side normalization in
// Shifts.js so server-side matching (attach-phones, extract dedup) agrees
// with what the user sees in the wizard.
export const normName = (s) =>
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
export const matchKeysOf = (e) => {
  const out = new Set();
  const idn = String(e.ID_nmbr == null ? "" : e.ID_nmbr).trim();
  const nm = normName(e.name);
  if (idn) out.add(`id:${idn}`);
  if (nm) out.add(`name:${nm}`);
  return out;
};

export const MAX_ADDS_PER_RUN = 30;
export const UPLOAD_KIND = "TABIT_EMPLOYEES";

const phoneKey = (p) => String(p ?? "").replace(/\D/g, "") || null;
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));

/**
 * Who punched, from the stored Tabit reports ([{ app, report }]) of `months` (["YYYY-MM"], null = every month in them):
 * Map(tabitId → { tabitId, name (the report's employee name, the payroll's key), punched }). A day row counts as a punch
 * when one of its blocks has a clock in or out.
 */
export const punchedPeople = (reports, months = null) => {
  const out = new Map();
  for (const { report } of reports || []) {
    for (const e of report?.data || []) {
      const id = e.header?.employee?.id;
      const name = String(e.header?.employee?.name || "").trim();
      if (id == null || !name) continue;
      const rows = (e.data || []).filter((r) => isDate(r.date) && (!months || months.some((m) => String(r.date).startsWith(`${m}-`))));
      const punched = rows.some((r) => Object.keys(r).some((k) => /^(start|end)_\d+$/.test(k) && r[k]));
      const cur = out.get(id) || { tabitId: id, name, punched: false };
      if (punched) cur.punched = true;
      out.set(id, cur);
    }
  }
  return out;
};

/**
 * The plan of one branch, pure. roster = the ACTIVE Tabit rows (employeesToRoster, with tabit_id), punched = punchedPeople(),
 * existing = the branch's employees rows [{ employee_id, name, phone, active, duplicate }], elsewhere = rows of the same
 * company in other branches [{ rest, name }] (a person already there is still added here, flagged alsoIn).
 * → { insert: [{ tabitId, name, phone, clockId, alsoIn }], reactivate: [{ employee_id, name, tabitId }],
 *     conflicts: [{ name, reason: "several_matches" | "same_name_in_tabit", matches }], matched, notPunched, skipped, capped }
 */
export const planEmployeeAdds = ({ roster = [], punched = new Map(), existing = [], elsewhere = [], maxInserts = MAX_ADDS_PER_RUN } = {}) => {
  const byName = new Map();
  const byPhone = new Map();
  const push = (map, k, v) => {
    if (!k) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(v);
  };
  for (const e of existing) {
    push(byName, normName(e.name), e);
    push(byPhone, phoneKey(e.phone), e);
  }
  const elsewhereBy = new Map();
  for (const e of elsewhere) push(elsewhereBy, normName(e.name), e.rest);
  const out = { insert: [], reactivate: [], conflicts: [], matched: 0, notPunched: 0, skipped: [], capped: false };
  const candidates = new Map(); // normName → [{ tabitId, name, phone, clockId }]
  for (const row of roster) {
    if (!row.active) continue;
    const p = row.tabit_id != null ? punched.get(row.tabit_id) : null;
    if (!p || !p.punched) {
      out.notPunched += 1;
      continue;
    }
    const first = row.first_name_raw || row.first_name || "";
    const fam = row.family_name_raw || row.family_name || "";
    const name = p.name || `${first} ${fam}`.trim();
    if (!name) {
      out.skipped.push({ tabitId: row.tabit_id, reason: "no_name" });
      continue;
    }
    // the name decides; the phone only when no name matches (attachRosterPhones puts a phone on a row matched by the first
    // name alone, so the phone can sit on another row of the branch — on production 2027-01-02 that made 5 false conflicts)
    const cand = new Map();
    for (const c of [name, `${first} ${fam}`, `${fam} ${first}`]) for (const m of byName.get(normName(c)) || []) cand.set(m.employee_id, m);
    if (cand.size === 0) for (const m of byPhone.get(phoneKey(row.phone)) || []) cand.set(m.employee_id, m);
    const matches = [...cand.values()];
    if (matches.length > 1) {
      out.conflicts.push({ name, reason: "several_matches", matches: matches.map((m) => ({ employee_id: m.employee_id, name: m.name, active: !!Number(m.active) })) });
      continue;
    }
    if (matches.length === 1) {
      const m = matches[0];
      if (!Number(m.active) && m.duplicate == null) out.reactivate.push({ employee_id: m.employee_id, name: m.name, tabitId: row.tabit_id });
      else out.matched += 1;
      continue;
    }
    push(candidates, normName(name), { tabitId: row.tabit_id, name, phone: row.phone || null, clockId: row.clock_id || null, alsoIn: [...new Set(elsewhereBy.get(normName(name)) || [])] });
  }
  for (const [, list] of candidates) {
    if (list.length === 1) out.insert.push(list[0]);
    else out.conflicts.push({ name: list[0].name, reason: "same_name_in_tabit", matches: list.map((c) => ({ tabitId: c.tabitId, phone: c.phone })) });
  }
  if (out.insert.length > maxInserts) out.capped = true;
  return out;
};

/**
 * One INSERT into employees — the wizard's (POST /payroll/employees) and the daily job's. row = { rest, company, name, ID_nmbr,
 * phone, rolesJson ("[]"), t101, global, hourly_wage, wage_type, new_wage_type, wage, travel, maxTravel, contractor }.
 * dropPhoneOnDuplicate: a phone another employee of the branch already has (UNIQUE (rest, phone)) → inserted without the
 * phone, phoneDropped true. → { insertId, phoneDropped }.
 */
export async function insertEmployee(row, { dropPhoneOnDuplicate = false } = {}) {
  const params = (phone) => ({
    rest: row.rest,
    company: row.company ?? null,
    name: row.name,
    ID_nmbr: row.ID_nmbr ?? null,
    phone,
    roles: row.rolesJson ?? "[]",
    t101: row.t101 ? 1 : 0,
    gbl: row.global ?? null,
    hw: row.hourly_wage ?? null,
    wt: row.wage_type || "gross",
    nwt: row.new_wage_type ?? null,
    wage: row.wage ?? null,
    tr: row.travel ?? null,
    mtr: row.maxTravel ?? null,
    ctr: Number(row.contractor) || 0,
  });
  const sql = `INSERT INTO employees (rest, company, name, ID_nmbr, phone, roles, t101, \`global\`, hourly_wage, wage_type, new_wage_type, wage, travel, maxTravel, contractor)
     VALUES (:rest, :company, :name, :ID_nmbr, :phone, CAST(:roles AS JSON), :t101, :gbl, :hw, :wt, :nwt, :wage, :tr, :mtr, :ctr)`;
  try {
    const [r] = await executeSql(sql, params(row.phone ?? null));
    return { insertId: r.insertId, phoneDropped: false };
  } catch (e) {
    if (!dropPhoneOnDuplicate || e.code !== "ER_DUP_ENTRY" || row.phone == null) throw e;
    const [r] = await executeSql(sql, params(null));
    return { insertId: r.insertId, phoneDropped: true };
  }
}

const loadReports = async (rest, months) => {
  if (!months?.length) return [];
  const ph = months.map((_, i) => `:m${i}`).join(", ");
  const [rows] = await executeSql(`SELECT app_id, report FROM tabit_shift_reports WHERE rest = :rest AND month IN (${ph})`, {
    rest,
    ...Object.fromEntries(months.map((m, i) => [`m${i}`, m])),
  });
  return (rows || []).map((r) => ({ app: r.app_id, report: typeof r.report === "string" ? JSON.parse(r.report) : r.report }));
};

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/**
 * The DB step of one branch: who punched (the stored reports of `months`) × Tabit's active roster × the branch's employees
 * → inserts and reactivations, logged as a file_uploads row kind TABIT_EMPLOYEES. dryRun: the plan only, nothing written,
 * no log row. TABIT_EMPLOYEE_ADD=0: nothing written, the plan is returned with mode "off".
 * → { mode: "apply" | "dry_run" | "off", months, tabitEmployees, punched, matched, notPunched, inserted: [{ employee_id, name,
 *     phone, phoneDropped, alsoIn }], reactivated: [{ employee_id, name }], wouldAdd: [names], conflicts, skipped, capped, errors }
 */
export async function addTabitEmployees(rest, company, roster, { dryRun = false, by = "tabit-shift-auto", months = [] } = {}) {
  const enabled = process.env.TABIT_EMPLOYEE_ADD !== "0";
  const mode = dryRun ? "dry_run" : enabled ? "apply" : "off";
  const reports = await loadReports(rest, months);
  const punched = punchedPeople(reports, months);
  const [existing] = await executeSql("SELECT employee_id, name, phone, active, duplicate FROM employees WHERE rest = :rest", { rest });
  const [elsewhere] = company
    ? await executeSql("SELECT rest, name FROM employees WHERE company = :company AND rest <> :rest AND active = 1 AND duplicate IS NULL", { company, rest })
    : [[]];
  const plan = planEmployeeAdds({ roster, punched, existing: existing || [], elsewhere: elsewhere || [] });
  const out = {
    mode,
    months,
    tabitEmployees: roster.filter((r) => r.active).length,
    punched: [...punched.values()].filter((p) => p.punched).length,
    matched: plan.matched,
    notPunched: plan.notPunched,
    inserted: [],
    reactivated: [],
    wouldAdd: plan.insert.map((c) => c.name),
    wouldReactivate: plan.reactivate.map((r) => r.name),
    conflicts: plan.conflicts,
    skipped: plan.skipped,
    capped: plan.capped,
    errors: [],
  };
  if (mode !== "apply") return out;
  if (!plan.capped) {
    for (const c of plan.insert) {
      try {
        const r = await insertEmployee({ rest, company: company || null, name: c.name, phone: c.phone, rolesJson: "[]", t101: 0, contractor: 0 }, { dropPhoneOnDuplicate: true });
        out.inserted.push({ employee_id: r.insertId, name: c.name, phone: r.phoneDropped ? null : c.phone, phoneDropped: r.phoneDropped, alsoIn: c.alsoIn });
      } catch (e) {
        out.errors.push({ name: c.name, issue: e.message });
      }
    }
  }
  for (const r of plan.reactivate) {
    try {
      await executeSql("UPDATE employees SET active = 1 WHERE employee_id = :id AND active = 0", { id: r.employee_id });
      out.reactivated.push({ employee_id: r.employee_id, name: r.name });
    } catch (e) {
      out.errors.push({ name: r.name, issue: e.message });
    }
  }
  const status = out.errors.length ? (out.inserted.length || out.reactivated.length ? "PARTIAL" : "FAILED") : out.conflicts.length || out.capped ? "PARTIAL" : "OK";
  try {
    const day = today();
    await executeSql(
      `INSERT INTO file_uploads (file_name, file_hash, file_size, kind, rest, company, period_from, period_to, status, result_json, user_email)
       VALUES (:file_name, :file_hash, :file_size, :kind, :rest, :company, :period_from, :period_to, :status, CAST(:result AS JSON), :user_email)`,
      {
        file_name: `Tabit Shift → employees ${months.join(", ")}`.slice(0, 255),
        file_hash: createHash("sha256").update(`${rest}|${day}|${JSON.stringify(out)}`).digest("hex"),
        file_size: 0,
        kind: UPLOAD_KIND,
        rest,
        company: company || null,
        period_from: day,
        period_to: day,
        status,
        result: JSON.stringify(out),
        user_email: by,
      },
    );
  } catch (e) {
    out.errors.push({ issue: `log: ${e.message}` });
  }
  return out;
}
