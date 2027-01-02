// Read the Tabit Shift detailed reports through its API (the same job as the admin's daily 06:30 run).
//
//   $ node scripts/tabit_shift_fetch.js                      dry run: current month, counts only
//   $ node scripts/tabit_shift_fetch.js --month 2026-09      dry run of September
//   $ node scripts/tabit_shift_fetch.js --month 2026-09 --apply   writes tabit_shifts (PRODUCTION DB)
//   $ node scripts/tabit_shift_fetch.js --employees [--apply]     the employee list → shift_employees + phones + new employees
//                                                                 who punched → employees (owner 2027-01-02); the dry run
//                                                                 prints "would add" per branch
//
// Needs TABIT_SHIFT_COMPANY / TABIT_SHIFT_USER / TABIT_SHIFT_PASSWORD in the root .env.
// Branches and their Tabit apps: "tabit_shift" in shared/restaurants.json.

import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: join(root, ".env") });

const { fetchTabitShift } = await import("../admin/server/modules/files.js");
const { syncTabitShiftEmployees } = await import("../admin/server/modules/payroll.js");
const { getDbPool } = await import("../admin/server/sources/dbpool.js");

const args = process.argv.slice(2);
const months = args.flatMap((a, i) => (a === "--month" ? [args[i + 1]] : []));
if (months.some((m) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m || ""))) {
  console.error("--month YYYY-MM");
  process.exit(1);
}
const apply = args.includes("--apply");

try {
  if (args.includes("--employees")) {
    const results = await syncTabitShiftEmployees({ dryRun: !apply });
    for (const r of results) {
      const { employeesAdded, ...rest } = r.result || {};
      console.log(`${r.branch.padEnd(10)} app ${r.apps.join("+").padEnd(10)} ${r.status}  ${r.error || JSON.stringify(rest)}`);
      if (employeesAdded) {
        const a = employeesAdded;
        console.log(`           employees: ${a.punched} punched in ${a.months.join(", ")}, ${a.matched} already in the table; ` +
          (a.mode === "apply" ? `added ${a.inserted.length}: ${a.inserted.map((x) => x.name + (x.phoneDropped ? " (phone dropped)" : "")).join(", ") || "—"}; reactivated: ${a.reactivated.map((x) => x.name).join(", ") || "—"}`
            : `would add ${a.wouldAdd.length}: ${a.wouldAdd.join(", ") || "—"}; would reactivate: ${a.wouldReactivate.join(", ") || "—"}${a.mode === "off" ? " (TABIT_EMPLOYEE_ADD=0: off)" : ""}`) +
          (a.conflicts.length ? `; conflicts: ${a.conflicts.map((c) => `${c.name} (${c.reason})`).join(", ")}` : "") + (a.capped ? "; CAPPED — nothing added" : "") + (a.errors.length ? `; errors: ${JSON.stringify(a.errors)}` : ""));
      }
    }
    if (!apply) console.log("dry run — nothing written (add --apply to write)");
    process.exitCode = results.some((r) => r.status === "FAILED") ? 1 : 0;
    throw null; // done
  }
  const results = await fetchTabitShift({ months: months.length ? months : undefined, dryRun: !apply, by: "tabit-shift-cli" });
  for (const r of results) console.log(`${r.month}  ${r.branch.padEnd(10)} app ${r.apps.join("+").padEnd(10)} ${r.status}  ${r.error || JSON.stringify(r.result)}`);
  if (!apply) console.log("dry run — nothing written (add --apply to write)");
  process.exitCode = results.some((r) => r.status === "FAILED") ? 1 : 0;
} catch (e) {
  if (e !== null) {
    console.error(e.message);
    process.exitCode = 1;
  }
} finally {
  // the employee sync reads the DB even in a dry run
  if (apply || args.includes("--employees")) await (await getDbPool()).end();
}
