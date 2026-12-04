// The break hours of a payroll month (one rule, used by the Shifts page AND the server's automatic payroll build — owner
// 2026-12-05: Joya builds the payslip file the way the page does). Total break hours for an employee: 0.5h for each day whose
// paid hours (h100 + h125 + h150) exceed 7, EXCLUDING hours worked in an hourly-min (tip-based) role — those never count toward
// the 7h threshold and are never charged a break. `isHourlyMin(role)` may be omitted (no wage config resolvable yet), which keeps
// the old no-exclusion behaviour. Computed from the employee's daily_breakdown (the extraction's per-day role entries). The
// meals component of the payslip (שווי ארוחות) = breaks / 0.5 (payroll.js buildExportRow).
export const computeBreaks = (emp, isHourlyMin) => {
  const bd = emp && emp.daily_breakdown;
  if (!bd || typeof bd !== "object") return 0;
  let total = 0;
  for (const entries of Object.values(bd)) {
    let dayTotal = 0;
    for (const e of entries || []) {
      if (e.role && isHourlyMin && isHourlyMin(e.role)) continue;
      dayTotal += (Number(e.h100) || 0) + (Number(e.h125) || 0) + (Number(e.h150) || 0);
    }
    if (dayTotal > 7) total += 0.5;
  }
  return total;
};
