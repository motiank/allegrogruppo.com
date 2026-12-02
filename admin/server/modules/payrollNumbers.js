// The payroll-software employee numbers (מס' עובד במיכפל / בשקלולית) crossed with the admin's employees — Local Data API
// `GET /employees/payroll-numbers` (owner 2026-12-02: "an API to cross an employee name with its Micpal number, so that
// the HQ can use it"). The index itself is `payroll_soft_ix`: the payroll software's own employee list, loaded from
// its file on the Shifts page (payroll.js /payroll/micpal/upload) — one row per employee number and company
// (restaurants.json `mic_company`: "096" = פסטה לינה in Micpal, "60" = פרימיום איטליה in Shiklulit) with the first
// name, the family name and the ID number. The admin's `employees` rows link to it by the ID number, like the payroll
// export does; a row with no ID link is still offered by its name.
//
// Pure here: the name cleaning and matching (`personKey`, `nameSkeleton`, `matchName`), the cross table
// (`crossNumbers`) and the search (`searchNumbers`). The route in localApi.js only loads the two tables.
// Names are typed in any spelling: the words are compared as written (cleaned), then by their consonant skeleton
// (the legal archive's rule: "baldman" finds "בלודמן"); a number query matches the number exactly.

import { createRequire } from "module";
import { normName } from "../../../shared/bankReconFilter.js";

const require = createRequire(import.meta.url);
const RESTAURANTS = require("../../../shared/restaurants.json");

const DUMMY_NUMBER = "9999"; // the "דמה" placeholder row of the index — no number

/** The payroll companies of restaurants.json: code → { code, label, payrollSoft, branches: [ids] }. */
export function payrollCompanies(restaurants = RESTAURANTS) {
  const out = new Map();
  for (const g of restaurants.restaurants || []) {
    const code = String(g.mic_company ?? "").trim();
    if (!code) continue;
    out.set(code, { code, key: g.key ?? null, label: g.label ?? null, payrollSoft: g.payroll_soft === "shik" ? "shik" : "mic", software: g.payroll_soft === "shik" ? "שקלולית" : "מיכפל", branches: (g.branches || []).map((b) => String(b.id)) });
  }
  return out;
}

// ── names (pure) ─────────────────────────────────────────────────────────

// Hebrew final letters → the regular ones, so a word compares the same at the end of a name and inside it
const FINALS = { "ך": "כ", "ם": "מ", "ן": "נ", "ף": "פ", "ץ": "צ" };
/**
 * A person's name cleaned for comparing: no Tabit " - role" suffix, no leading *, no emoji or other symbols, no quotes or
 * dashes, final letters unfolded, lower case, one space between words. "נטע וינר - ברמנית" → "נטע וינר"; "אלמוש🧜🏻‍♂️" → "אלמוש".
 */
export function cleanName(s) {
  const raw = String(s ?? "").replace(/^\*+/, "").replace(/\s+-\s+[^-]+$/, "");
  return normName(raw)
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/[ךםןףץ]/g, (ch) => FINALS[ch])
    .replace(/\s+/g, " ")
    .trim();
}
/** The cleaned words of a name, sorted (the payroll file keeps the family name apart; the bank writes "last first"). */
export const nameWords = (s) => cleanName(s).split(" ").filter(Boolean);
export const personKey = (s) => nameWords(s).sort().join(" ");

// the consonant skeleton (legalArchive.js rule): Hebrew letters → Latin consonants, vowels and doubles dropped
const HEB = { "ב": "b", "ג": "g", "ד": "d", "ז": "z", "ח": "h", "ט": "t", "כ": "k", "ל": "l", "מ": "m", "נ": "n", "ס": "s", "פ": "p", "צ": "s", "ק": "k", "ר": "r", "ש": "s", "ת": "t" };
/** The consonant skeleton of one word ("בלודמן" → "bldmn", "Baldman" → "bldmn", "כהן" and "Cohen" → "kn"; ה is silent, ח = ch / kh). */
export function nameSkeleton(word) {
  const w = cleanName(word);
  if (/[א-ת]/.test(w)) return [...w].map((ch) => HEB[ch] ?? "").join("").replace(/(.)\1+/g, "$1");
  return w
    .replace(/sch|sh|tz|ts/g, "s")
    .replace(/ch|kh/g, "H") // ח, kept apart from a lone h
    .replace(/ph|f/g, "p")
    .replace(/h/g, "") // a lone h is a silent ה ("Cohen" → "kn", like כהן)
    .replace(/H/g, "h")
    .replace(/[vw]/g, "b")
    .replace(/[cq]/g, "k")
    .replace(/x/g, "ks")
    .replace(/[aeiouy]/g, "")
    .replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1");
}

/**
 * How well a typed name fits a person's name (pure): 3 = the same words (any order); 2 = every typed word is a word
 * of the name, or its start (3+ letters) — "אבי כהן" fits "אברהם כהן"? no, but "אבר כהן" does; 1 = every typed word
 * has the consonant skeleton of a word of the name ("baldman" → "בלודמן"); 0 = no fit. One typed word is enough
 * for a fit, so "כהן" lists every Cohen (the caller shows the count).
 */
export function matchName(query, name) {
  const q = nameWords(query);
  const n = nameWords(name);
  if (!q.length || !n.length) return 0;
  if (q.length === n.length && personKey(query) === personKey(name)) return 3;
  if (q.every((w) => n.some((x) => x === w || (w.length >= 3 && x.startsWith(w))))) return 2;
  const sk = n.map(nameSkeleton);
  if (q.every((w) => { const s = nameSkeleton(w); return s.length >= 2 && sk.includes(s); })) return 1;
  return 0;
}

// ── the cross table (pure) ───────────────────────────────────────────────

const idKey = (v) => {
  const s = String(v ?? "").trim().replace(/\D/g, "").replace(/^0+/, "");
  return s && s !== "0" ? s : null;
};
const text = (v) => String(v ?? "").trim();

/**
 * The payroll-software numbers crossed with the admin's employees (pure).
 *   index rows: payroll_soft_ix { keyName, mic_nmbr, name, family, company, ID_nmbr }
 *   employees:  employees { employee_id, rest, name, ID_nmbr, active, contractor, duplicate }  (duplicates are skipped)
 *   companies:  payrollCompanies()
 * One row per index entry (the dummy 9999 left out): { employeeNumber, firstName, lastName, name, company: { code, label,
 * software, payrollSoft }, employee: { employeeId, name, branch, active, contractor } | null, linkedBy: 'id' | 'name' | null,
 * sameNameCount? }. Then one row per admin employee that no index row took: employeeNumber null, employee set, linkedBy
 * null — the people without a form 101 in the payroll software yet. The link by ID is the one the payroll export uses;
 * a link by name (same cleaned words, one candidate on each side, the employee's branch in the company) is marked
 * 'name' so the caller can say it is a guess. ID numbers never leave this function.
 */
export function crossNumbers(index, employees, companies = payrollCompanies()) {
  const emps = (employees || []).filter((e) => e.duplicate == null || e.duplicate === "" || e.duplicate === 0);
  const empById = new Map();
  for (const e of emps) { const k = idKey(e.ID_nmbr); if (k && !empById.has(k)) empById.set(k, e); }
  const empByName = new Map(); // personKey → [employees]
  for (const e of emps) { const k = personKey(e.name); if (k) empByName.set(k, [...(empByName.get(k) || []), e]); }
  const companyOf = (code) => companies.get(String(code ?? "").trim()) || { code: text(code) || null, label: null, software: null, payrollSoft: null, branches: [] };
  const shape = (c) => ({ code: c.code, label: c.label, software: c.software, payrollSoft: c.payrollSoft });
  const empOut = (e) => ({ employeeId: Number(e.employee_id), name: text(e.name), branch: text(e.rest) || null, active: Number(e.active) === 1, contractor: Number(e.contractor) === 1 });
  const taken = new Set();
  const rows = [];
  const nameCount = new Map();
  for (const r of index || []) {
    const number = text(r.keyName) || text(r.mic_nmbr);
    if (!number || number === DUMMY_NUMBER) continue;
    const first = text(r.name), last = text(r.family);
    const full = [first, last].filter(Boolean).join(" ");
    const co = companyOf(r.company);
    let emp = empById.get(idKey(r.ID_nmbr)) || null;
    let linkedBy = emp ? "id" : null;
    if (!emp) {
      // by name: one employee with the same words, in a branch of this company (or any branch when the company lists none)
      const cands = (empByName.get(personKey(full)) || []).filter((e) => !taken.has(e.employee_id) && (!co.branches.length || co.branches.includes(text(e.rest))));
      if (cands.length === 1) { emp = cands[0]; linkedBy = "name"; }
    }
    if (emp) taken.add(emp.employee_id);
    const key = personKey(full);
    nameCount.set(key, (nameCount.get(key) || 0) + 1);
    rows.push({ employeeNumber: number, firstName: first || null, lastName: last || null, name: full || null, company: shape(co), employee: emp ? empOut(emp) : null, linkedBy, _key: key });
  }
  for (const r of rows) {
    if (nameCount.get(r._key) > 1) r.sameNameCount = nameCount.get(r._key);
    delete r._key;
  }
  // the employees no index row took: no number = no form 101 yet (a contractor never gets one)
  const noNumber = emps
    .filter((e) => !taken.has(e.employee_id))
    .map((e) => ({ employeeNumber: null, firstName: null, lastName: null, name: text(e.name), company: shape(companies.get([...companies.values()].find((c) => c.branches.includes(text(e.rest)))?.code) || companyOf(null)), employee: empOut(e), linkedBy: null }));
  return [...rows, ...noNumber];
}

/**
 * The rows that answer a query (pure): q = a number → the rows with that employee number (exactly); q = a name → the rows
 * whose payroll name or admin name fits (matchName), best fit first; no q → every row. company = a payroll company code
 * ("096" / "60") or a restaurants.json company key; branch = admin branch ids (rows of employees in them, or of the
 * company that holds them). Returns { rows, fit } — fit = the best fit found (3 exact … 1 skeleton, 0 none).
 */
export function searchNumbers(rows, { q = "", company = "", branch = [], companies = payrollCompanies() } = {}) {
  let list = rows || [];
  const co = text(company);
  if (co) {
    const byKey = [...companies.values()].find((c) => c.key === co);
    const code = byKey ? byKey.code : co;
    list = list.filter((r) => r.company?.code === code);
  }
  const branches = (Array.isArray(branch) ? branch : String(branch || "").split(",")).map(text).filter(Boolean);
  if (branches.length) {
    const codes = new Set([...companies.values()].filter((c) => c.branches.some((b) => branches.includes(b))).map((c) => c.code));
    list = list.filter((r) => (r.employee ? branches.includes(r.employee.branch) : codes.has(r.company?.code)));
  }
  const query = text(q);
  if (!query) return { rows: list, fit: null };
  if (/^\d+$/.test(query)) {
    const n = query.replace(/^0+/, "") || "0";
    const hit = list.filter((r) => r.employeeNumber != null && String(r.employeeNumber).replace(/^0+/, "") === n);
    return { rows: hit, fit: hit.length ? 3 : 0 };
  }
  const scored = list
    .map((r) => ({ r, fit: Math.max(matchName(query, r.name), matchName(query, r.employee?.name)) }))
    .filter((x) => x.fit > 0)
    .sort((a, b) => b.fit - a.fit || Number(!!b.r.employeeNumber) - Number(!!a.r.employeeNumber) || String(a.r.name || a.r.employee?.name).localeCompare(String(b.r.name || b.r.employee?.name), "he"));
  const best = scored[0]?.fit || 0;
  // an exact or word fit hides the skeleton guesses; the skeleton guesses show only when nothing better exists
  const kept = scored.filter((x) => (best >= 2 ? x.fit >= 2 : true));
  return { rows: kept.map((x) => ({ ...x.r, fit: x.fit })), fit: best };
}
