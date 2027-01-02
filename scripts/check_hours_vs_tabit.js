// The rule when testing hours (owner 2027-01-02: "the calculation of the hours does not settle with the final report from the
// Shift — compare the API of the final reports with the report in the chat"): build a branch's month the way /payroll/build
// does (nothing saved, no Tabit refresh) and print every employee's hours by rate next to Tabit's FINAL report, with the verdict
// of shared/hoursReconcile.js. Read only — but the root .env points at the PRODUCTION DB.
//
//   $ node scripts/check_hours_vs_tabit.js --branch 5ff419934676f0fddabaef3a --month 2026-12 [--name אריק]
//
// Run it before calling any hours answer of the chat right: the chat's table must show the same figures per employee.

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: join(root, ".env") });

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const branch = opt("--branch");
const month = opt("--month");
const nameFilter = opt("--name");
if (!branch || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "")) {
  console.error("usage: node scripts/check_hours_vs_tabit.js --branch <restaurant id> --month YYYY-MM [--name <part of a name>]");
  process.exit(1);
}

const { buildMonthPayroll, builtPayrollSummary } = await import("../admin/server/modules/payroll.js");
const { getDbPool } = await import("../admin/server/sources/dbpool.js");

const f = (x, w = 8) => (x == null || x === "" ? "—" : String(Math.round(Number(x) * 100) / 100)).padStart(w);
const h = (x, w = 8) => String(x).padStart(w);
try {
  const build = await buildMonthPayroll(branch, month, { refresh: false });
  if (!build) {
    console.log(`no Tabit Shift report stored for ${branch} ${month}`);
    process.exitCode = 1;
  } else {
    const summary = builtPayrollSummary(build);
    const rows = summary.employees.filter((e) => !nameFilter || String(e.name).includes(nameFilter));
    console.log(`${summary.branch} ${summary.month} — ${summary.reports} Tabit report(s), fetched ${summary.fetchedAt}`);
    console.log("ours = the payroll's hours by rate (after breaks, שבת/חג inside the 150%); tabit = Tabit's final report (before breaks)\n");
    console.log(["employee".padEnd(28), "side ", h("100%"), h("125%"), h("150%"), h("שבת/חג"), h("total"), h("breaks"), " verdict"].join(" "));
    for (const e of rows) {
      const o = e.hoursByRate || {};
      const t = e.tabit;
      console.log([String(e.name).padEnd(28), "ours ", f(o.h100), f(o.h125), f((o.h150 || 0) - (o.rest150 || 0)), f(o.rest150), f(o.total), f(o.breaks), e.tabitCheck ? (e.tabitCheck.ok ? " OK" : " GAP") : " no Tabit row"].join(" "));
      if (t) console.log([" ".repeat(28), "tabit", f(t.h100), f(t.h125), f(t.h150), f(t.rest), f(t.total), h("—"), e.tabitCheck && !e.tabitCheck.ok ? "  " + e.tabitCheck.note : ""].join(" "));
    }
    const c = summary.issues.tabitCheck;
    console.log(`\nchecked ${c.checked}, settle ${c.ok}, gaps ${c.notOk.length}${c.missing.length ? `, without a Tabit row: ${c.missing.join(", ")}` : ""}`);
    for (const x of c.notOk) console.log(`  ${x.name}: ${x.note}`);
    process.exitCode = c.notOk.length ? 2 : 0;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await (await getDbPool()).end();
}
