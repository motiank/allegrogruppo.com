// Tests of the payroll-software employee numbers crossed with the employees (admin/server/modules/payrollNumbers.js,
// Local Data API GET /employees/payroll-numbers). No database: made-up index and employee rows.
//   node --test scripts/test_payroll_numbers.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, personKey, nameSkeleton, matchName, crossNumbers, searchNumbers, payrollCompanies } from "../admin/server/modules/payrollNumbers.js";

const COMPANIES = payrollCompanies({
  restaurants: [
    { key: "premium", label: "פרימיום איטליה", payroll_soft: "shik", mic_company: "60", branches: [{ id: "b-joya" }] },
    { key: "pastalina", label: "פסטה לינה", payroll_soft: "mic", mic_company: "096", branches: [{ id: "b-raanana" }, { id: "b-herzliya" }] },
  ],
});

// the software's list: number, first name, family name, company, ID
const INDEX = [
  { keyName: "713", mic_nmbr: "713", name: "ברונו", family: "מרשטיין", company: "096", ID_nmbr: "012345678" },
  { keyName: "540", mic_nmbr: "540", name: "יובל", family: "חטואל", company: "096", ID_nmbr: "223456789" },
  { keyName: "623", mic_nmbr: "623", name: "עופרי", family: "חדד", company: "096", ID_nmbr: "323456789" },
  { keyName: "278", mic_nmbr: "278", name: "עיסא", family: "אבו סרור", company: "096", ID_nmbr: "423456789" },
  { keyName: "487", mic_nmbr: "487", name: "אריאל", family: "בר שלום", company: "60", ID_nmbr: "523456789" },
  { keyName: "9999", mic_nmbr: "9999", name: "דמה", family: "", company: "096", ID_nmbr: null },
  { keyName: "900", mic_nmbr: "900", name: "דוד", family: "כהן", company: "096", ID_nmbr: "623456789" },
  { keyName: "901", mic_nmbr: "901", name: "דוד", family: "כהן", company: "60", ID_nmbr: "723456789" },
];
// the admin's employees: messy names, some linked by ID, one by name only, one with no number
const EMPLOYEES = [
  { employee_id: 1, rest: "b-raanana", name: "ברונו מרשטיין - טבח", ID_nmbr: "12345678", active: 1, contractor: 0, duplicate: null },
  { employee_id: 2, rest: "b-raanana", name: "יובל חטואל 😜", ID_nmbr: "0", active: 1, contractor: 0, duplicate: null }, // by name
  { employee_id: 3, rest: "b-herzliya", name: "*עופרי חדד", ID_nmbr: "323456789", active: 0, contractor: 0, duplicate: null },
  { employee_id: 4, rest: "b-raanana", name: "נטע וינר - ברמנית", ID_nmbr: null, active: 1, contractor: 0, duplicate: null }, // no number
  { employee_id: 5, rest: "b-raanana", name: "ברונו מרשטיין", ID_nmbr: null, active: 0, contractor: 0, duplicate: 1 }, // a duplicate row
  { employee_id: 6, rest: "b-joya", name: "אריאל בר-שלום", ID_nmbr: "523456789", active: 1, contractor: 0, duplicate: null },
  { employee_id: 7, rest: "b-raanana", name: "משה קבלן", ID_nmbr: null, active: 1, contractor: 1, duplicate: null }, // a contractor, never gets one
];

test("cleanName / personKey: role suffix, *, emoji, quotes and dashes go; final letters unfold; words sort", () => {
  assert.equal(cleanName("נטע וינר - ברמנית"), "נטע וינר");
  assert.equal(cleanName("*עופרי חדד"), "עופרי חדד");
  assert.equal(cleanName("אלמוש🧜🏻‍♂️🕺🏼😍💕"), "אלמוש");
  assert.equal(cleanName("אריאל בר-שלום"), "אריאל בר שלומ"); // a final letter unfolds (a key, never shown)
  assert.equal(personKey("כהן דוד"), personKey("דוד כהן"));
  assert.equal(personKey("יובל חטואל 😜"), "חטואל יובל");
  assert.equal(cleanName("אבו סרור עיסאם"), "אבו סרור עיסאמ");
});

test("nameSkeleton: Hebrew and Latin spellings of one name meet", () => {
  assert.equal(nameSkeleton("בלודמן"), nameSkeleton("Baldman"));
  assert.equal(nameSkeleton("כהן"), "kn");
  assert.equal(nameSkeleton("Cohen"), "kn");
  assert.equal(nameSkeleton("מרשטיין"), nameSkeleton("Marstein"));
  assert.equal(nameSkeleton("חיים"), nameSkeleton("Chaim"));
});

test("matchName: 3 the same words, 2 every typed word (or its start) is in the name, 1 by skeleton, 0 none", () => {
  assert.equal(matchName("מרשטיין ברונו", "ברונו מרשטיין - טבח"), 3);
  assert.equal(matchName("ברונו", "ברונו מרשטיין"), 2);
  assert.equal(matchName("מרש ברונו", "ברונו מרשטיין"), 2);
  assert.equal(matchName("bruno marstein", "ברונו מרשטיין"), 1);
  assert.equal(matchName("Cohen", "דוד כהן"), 1);
  assert.equal(matchName("אבי", "ברונו מרשטיין"), 0);
  assert.equal(matchName("", "ברונו"), 0);
});

test("crossNumbers: linked by ID, else by one same-named employee of the company; the dummy out; the employees left over have no number", () => {
  const rows = crossNumbers(INDEX, EMPLOYEES, COMPANIES);
  const by = (n) => rows.find((r) => r.employeeNumber === n);
  assert.equal(rows.some((r) => r.employeeNumber === "9999"), false);
  assert.deepEqual(by("713").employee, { employeeId: 1, name: "ברונו מרשטיין - טבח", branch: "b-raanana", active: true, contractor: false });
  assert.equal(by("713").linkedBy, "id");
  assert.equal(by("713").company.label, "פסטה לינה");
  assert.equal(by("713").company.software, "מיכפל");
  assert.equal(by("540").linkedBy, "name");
  assert.equal(by("540").employee.employeeId, 2);
  assert.equal(by("623").linkedBy, "id");
  assert.equal(by("623").employee.active, false);
  assert.equal(by("278").employee, null);
  assert.equal(by("487").company.software, "שקלולית");
  assert.equal(by("487").employee.employeeId, 6);
  assert.equal(by("900").sameNameCount, 2);
  assert.equal(by("901").sameNameCount, 2);
  // no ID numbers anywhere in the answer
  assert.equal(JSON.stringify(rows).includes("ID_nmbr"), false);
  assert.equal(JSON.stringify(rows).includes("12345678"), false);
  // the employees no row took: Neta (no number, active) and the contractor; the duplicate row (5) is skipped
  const none = rows.filter((r) => !r.employeeNumber);
  assert.deepEqual(none.map((r) => r.employee.employeeId).sort(), [4, 7]);
  assert.equal(none[0].company.label, "פסטה לינה");
  assert.equal(rows.length, 7 + 2);
});

test("searchNumbers: a number exactly; a name by fit, the skeleton guesses only when nothing better; company and branch filters", () => {
  const rows = crossNumbers(INDEX, EMPLOYEES, COMPANIES);
  assert.deepEqual(searchNumbers(rows, { q: "713", companies: COMPANIES }).rows.map((r) => r.name), ["ברונו מרשטיין"]);
  assert.equal(searchNumbers(rows, { q: "0713", companies: COMPANIES }).rows.length, 1);
  assert.equal(searchNumbers(rows, { q: "5", companies: COMPANIES }).fit, 0);
  const bruno = searchNumbers(rows, { q: "מרשטיין ברונו", companies: COMPANIES });
  assert.equal(bruno.fit, 3);
  assert.deepEqual(bruno.rows.map((r) => [r.employeeNumber, r.fit]), [["713", 3]]);
  // the admin's messy name is searched too
  assert.equal(searchNumbers(rows, { q: "נטע וינר", companies: COMPANIES }).rows[0].employee.employeeId, 4);
  // a skeleton guess, shown because nothing fits better
  const latin = searchNumbers(rows, { q: "bruno marstein", companies: COMPANIES });
  assert.equal(latin.fit, 1);
  assert.equal(latin.rows[0].employeeNumber, "713");
  // two David Cohens: both, with the company telling them apart
  const cohen = searchNumbers(rows, { q: "דוד כהן", companies: COMPANIES });
  assert.deepEqual(cohen.rows.map((r) => r.company.code).sort(), ["096", "60"]);
  assert.deepEqual(searchNumbers(rows, { q: "דוד כהן", company: "60", companies: COMPANIES }).rows.map((r) => r.employeeNumber), ["901"]);
  assert.deepEqual(searchNumbers(rows, { q: "דוד כהן", company: "premium", companies: COMPANIES }).rows.map((r) => r.employeeNumber), ["901"]);
  // branch: the employees of the branch, and the company's unlinked rows
  const raanana = searchNumbers(rows, { branch: ["b-raanana"], companies: COMPANIES }).rows;
  assert.equal(raanana.some((r) => r.employeeNumber === "487"), false);
  assert.equal(raanana.some((r) => r.employeeNumber === "278"), true);
  assert.equal(raanana.some((r) => r.employeeNumber === "623"), false);
  assert.equal(searchNumbers(rows, { companies: COMPANIES }).rows.length, 9);
});
