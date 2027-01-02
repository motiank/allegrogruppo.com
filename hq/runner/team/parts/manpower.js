// Manpower: staffing forecast and plans, shifts, attendance, employees and wages, labor cost, manpower changes, the employee number, payroll files.
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- "Why do we need N <role> on <day> <shift>?" in a STAFFING_PLAN → staffing_plan_lines with planId, date,
  shiftCode, roleCode, and staffing_forecast for that slot.
- "Show demand on recent <weekday>s" → shift_demand_recent.
- "How many employees / cooks / waiters … do we need in each shift next week (or in a given week)" with no
  STAFFING_PLAN in focus → staffing_forecast_week (locationId; weekStart only for another week). It needs
  no plan and no stored rules. With no single location, run it for each location in scope (up to the limit).
- Past shifts as they really were (the Tabit clock times): "how many diners per waiter / cook did we
  have", "were we over- or under-staffed last week", "how many waiters worked on Friday evening",
  "evaluate the staffing of …" → staffing_actual (locationId, from, to; role = the role name in Hebrew,
  e.g. "מלצר", only when one role is named). A past period → staffing_actual; a coming week →
  staffing_forecast_week. With no single location, run it for each location in scope (up to the limit).
- The shifts themselves (the clock rows of the Tabit report): "the shifts of <person> in <month>", "הצג את המשמרות של",
  "מתי עבד", "when did X work", "who worked on <date>", "who was in the evening shift on <date>", "מי היה במשמרת ערב",
  "by role" → clock_rows (locationIds, from, to; q = part of the person's name; shift = "morning" | "evening" when one
  shift is named; role = the role name in Hebrew when one role is named). Never answer these from employees (it has
  only totals). With wages also asked → add employees.
- Attendance reports — "דיווחי נוכחות", "נוכחות", "שעון נוכחות", "בעיות בנוכחות", "attendance", "clock reports", "who forgot
  to clock out", "who did not come", "who came without being in the plan" → attendance_report (locationIds, from, to;
  no period named → the current month up to today). It is about the Tabit Shift clock report ONLY: never add sales,
  staffing, labor cost or employees calculations to it unless the question asks for them.
- "What does an average shift look like" / "how many diners on Sunday morning" → shift_profile.
  In a STAFFING_PLAN context, expected diners or demand of a slot of that plan → staffing_forecast
  (planId, date, shiftCode), never shift_profile or staffing_forecast_week.
- The manpower menu (owner, 2026-11-04), in any area:
  · "עובדים פעילים", "active employees", the employees who worked this month → employees with from = the 1st of
    this month, to = today (workedOnly). It is enough alone.
  · "שכר עובדים", "employee wages", the employees with their wage and roles this month → employees with the same
    period (the wage and the rate per role of each person). It is enough alone.
    "This month" is only the default: a period named in the question wins ("בחודש האחרון", "בחודש שעבר", "last
    month" = the whole month before; a named month = that month).
  · "גיליון התלושים" (the owner's name for it, 2026-12-05), "גיליון תלושים", "קובץ תלושים", "תלוש", "תלושים", "שכר של <חודש>
    לאקסל", "payslip sheet / Excel", and "ייצוא למיכפל", "קובץ למיכפל", "export to
    Micpal / Shiklulit" → payroll_files (locationIds; month only when a month is named — "this month" or no month = leave
    month out: the month before today's is built, because a payroll is made after its month ends). It ALWAYS runs the full
    process (owner 2026-12-05): the month is read again from Tabit Shift, the payroll is built as the admin's Shifts page does,
    the files go to the Drive folder, and the shift issues come with them. There is no "saved" option. It is enough alone —
    never add payroll_issues, clock_rows or attendance_report to it.
- Employees, their names, roles and wages ("who works in …", "what is X's hourly wage", "average wage of a waiter",
  "who earns above N", "list the cooks", "שכר", "שכר שעתי", "עובדים", "תעריף") → employees (locationIds; q = part of a
  name when one person is named; role = the role name in Hebrew when one role is named; active "all" only when
  former employees are asked about). "Who worked" / "the employees who worked in <period>" / hours per person →
  employees with from / to (only the people with clock times in the period, each with hours per role). "New
  employees" / "עובדים חדשים" / "who has no 101" / "טופס 101" → employees with from / to (no period named → the
  current month up to today). For labor cost in money over a period use labor_summary instead.
- THE DEPARTMENT (owner 2027-01-02: a kitchen employee was left out of "the kitchen" because his punches had no role):
  "במטבח", "עובדי המטבח", "the kitchen", "טבחים" as a group → employees with from / to and department "kitchen";
  "באולם", "the floor", "מלצרים" as a group → department "floor". The department is the Tabit clock the person
  punched on (Raanana has a kitchen clock and a floor clock), NOT the role words — never pick kitchen people by
  role names, and never leave out a person whose punches say בלת"מ (= no planned role). Everyone with department
  "kitchen" is in, linked to an employee record or not (unlinkedClockNames carry the department too). For "the shifts
  of the kitchen" → clock_rows with department "kitchen".
- "שעות לפי תעריף" / "hours at 100 / 125 / 150%" / "שעות נוספות" of the employees of a month → payroll_files (its
  employees carry hoursByRate and byRole for everyone, paid or not) PLUS employees with from / to (the names, the
  numbers, the department, the clock hours); both in one round.
- MANPOWER CHANGES (owner 2026-12-03): "מי עזב", "עובדים שעזבו", "מי חדש ומי עזב", "שינויים בכוח אדם", "תנועת עובדים",
  "who left", "leavers and joiners", "staff / manpower changes", "worked in <month A> and not in <month B>" →
  staff_changes with month = the LATER month ("YYYY-MM"; "last month" / no month named = leave month out: the last full
  month is the default; "this month" = the current month). ONE calc: it compares the month with the month before it by
  the clock times and gives every person's name and employee number. Never two employees calcs for this, and never
  employee_number for the numbers — they are already in the rows.
- The employee NUMBER in the payroll software ("מספר מיכפל", "מספר עובד במיכפל / בשקלולית", "מה המספר של X
  במיכפל", "מי זה עובד 713", "employee number", "Micpal number") → employee_number with q = the name as typed (any
  spelling) or the number; company only when the user names the company. "Who has no Micpal number" / the whole
  cross list → employee_number with all: true (linked "0" for the one-sided rows). Never employees for a number.`;

export const write = `- A week forecast (staffing_forecast_week): one line per day, morning and evening, with the expected
  diners and the people per role (e.g. "ראשון בוקר: 53 סועדים — מלצר 2, פס קר 1"). Then one line on how it
  was learned (the weeks in learnedFrom, "diners per person" per role from the clock times). If staffData is
  not "ok", say the clock times are missing and give only the expected diners.
- Past shifts (staffing_actual): start with the diners per person of each role in the morning and the
  evening (summary), then the shifts with the biggest differences (mostOver, mostUnder): date, shift,
  diners, people vs needed. "Needed" is by the branch's own usual diners per person in learnedFrom — say
  so. You may name the days without sales (missingDays.sales) as closed days. If staffData is not "ok", say the clock times are missing.
- Shifts (clock_rows): a table, one row per clock row: date (with the weekday), shift, role, clock in, clock out, hours
  (several people: a name column first; by role: sorted by role). An open row (open true) has "—" for the missing time —
  say how many. Then the totals of people (days, hours). shown < count → say how many rows are not shown. Clock hours
  are raw, before the payroll rules.
- Attendance reports (attendance_report, דיווחי נוכחות): only the Tabit Shift clock report; the problems in it, in this
  order, per restaurant:
  1. open shifts: missingExit (entry without exit) and missingEntry (exit without entry) — date, name, role, the time
     that exists. stillAtWorkToday is not a problem (today's shift is not over): at most one short line.
  2. no-shows (noShow): in the work plan (סידור עבודה) that day but no clock times — date, name, planned shift/role.
  3. not in the plan (notInPlan): clock times on a day the person was not in the plan — date, name, role, times.
  Put each list with 3 rows or more in a table (several restaurants: one table with a restaurant column). No problems
  → say so. Say which days the plan was compared (comparedDays); plan.available false or notCompared → say there is no
  work plan to compare for that period (the plan is copied from Tabit Shift from the week of 25.10.2026). A day
  with published false had a plan that was not published yet — say so. plannedDaysWithoutClockRows = planned days with
  no clock times at all (a closed day, or the report is missing) — name them, do not list everyone as no-show.
- Manpower changes (staff_changes; owner 2026-12-03: "provide only the name and the Micpal number"): first line = the
  location(s), the month and the month before (month, monthBefore), the counts (counts.left, counts.new). Then two tables
  — "עזבו" (left) and "חדשים" (new) — with EXACTLY two columns: "עובד" and "מס' עובד במיכפל" (or "בשקלולית" by payrollSoftware).
  No hours, roles, wages or locations in the tables unless the user asks for them. A row with no employeeNumber → "—" and,
  when inEmployees is false, "(לא ברשימת העובדים)" after the name; numberBy "name" → the number with "?" and one closing
  line that those were matched by the name only. Say in one line that "left" means clocked in the month before and not in
  the month (rule) — not a resignation on record. Empty list → one line "אף אחד לא עזב" / "אין עובדים חדשים".
- Employee number (employee_number): verdict "one" → one line: the name, the number, the software and company
  ("ברונו מרשטיין – מספר עובד 713 במיכפל (פסטה לינה)"); add "(לפי השם בלבד – לא ודאי)" when linkedBy is "name" and
  "(עובד לא פעיל)" when the Allegro employee is inactive. "several" → a short table (name, number, company, Allegro
  location, how linked) and say what tells them apart. "no_number_yet" → the person is in Allegro but has no number
  in the payroll software yet (no form 101) — never invent a number. "not_found" → say nobody with that name or
  number was found, and name the fit tried. A fit "skeleton" is a guess by the sound of the name — say so. Never
  write ID numbers (the calc has none).
- Employees (employees): wages are gross unless the wage type ends in _net (then say net); a global_* wage is a
  monthly amount, not hourly; hourly_min_* = the minimum wage. Give a person's rate per role when it differs.
  A list of people → a table (one row per person, or per person and role: name, role, hours, hourly rate / monthly
  wage) and ALWAYS a column "מס' עובד" with employeeNumber (owner 2026-12-03: on every employee list the number must be
  there when it exists — always; the header names the software: "מס' עובד במיכפל", or "בשקלולית" when payrollSoftware says so;
  no number → "—"; numberBy "name" → the number with "?" after it and one line that it was matched by the name only; never
  write "לא הופיע ברשימה" when the row has a number). Up to 150 rows (a person with 2–3 roles: one row per role); more → the count, byRole and the people
  with the most hours, and say how many are not shown. With a period, name the
  unlinkedClockNames (clock times Allegro could not link to an employee) and their hours — in the SAME table when the
  question is about the people of a department or "who worked" (a row with "(לא ברשימת העובדים)" after the name and "—"
  for the number), not in a side note. THE DEPARTMENT (department: kitchen / floor) is the Tabit clock the person punched
  on — a person with department "kitchen" is a kitchen employee, whatever the role words say (בלת"מ = a punch with no
  planned role, not a role); never write "not sure if kitchen" about such a person, and never judge the department by roles.
  TWO HOUR FIGURES (owner 2027-01-02: "108.19 vs 131.20"): hoursWorked = every punched pair once (ours); tabitHours =
  Tabit's own month total, which counts a day punched twice (overlapDates) TWICE and a day with exits only (noEntryDates)
  as 0. When a person's two figures differ, give ours in the table and, under it, one line per such person: Tabit's
  figure and the days that make the difference ("בטאביט 131.20: 22.12 ו-31.12 נספרו פעמיים; 25.12 ו-30.12 בלי כניסה").
  Never call either figure wrong and never pick the bigger one silently.
  A NEW EMPLOYEE (עובד חדש) is, by the owner's rule: worked in the period AND has no employee number in Micpal,
  which means the person has not handed in form 101 yet (newEmployee / newEmployees). Never call someone new by
  their start date or by the date they were added; someone with a Micpal number is not new, and an employee
  marked as a contractor (עובד קבלן) is never new. In
  newEmployees.notLinkedLocations no one has a Micpal number in the admin (no ID numbers): say that new employees
  cannot be told there.
- Labor cost (labor_summary cost): the numbers are the Allegro admin's own, computed with its payroll rules — never
  recompute, estimate or "correct" them. Give "עלות עבודה" = laborCost (hours after breaks at 100/125/150% × the role's wage;
  a tip-based role counts only its completion (השלמה), not its wage or tips; monthly salaries) and its % (laborPct.laborCost), and
  "ברוטו בתלוש" = payslipGross (wages + travel + bonus) and its % (laborPct.payslipGross), as two separate numbers.
  Say per month where the payroll came from (payrollMonths: saved = the saved payroll; tabit = built from the Tabit
  reports, not saved yet, can still change; none = no payroll). hoursWithoutWage > 0 → the cost is too low by those
  hours: say how many and name peopleWithoutWage (inEmployees false = not in the employees table; true = a role with
  no wage) so they can be fixed in the admin Employees page.
  complete false (hoursWithoutWagePct over 2%) → the cost and its % are NOT the real labor cost: say so first, with
  hoursWithoutWagePct, and never present the % as the restaurant's labor %. Employer cost (pension, social security) is not included.
  cost null = no payroll for the period: say so, give no labor cost.
- Payroll files (payroll_files, built true): the files are in the Drive folder (drive.tlush = the payslip sheet, drive.import =
  the Micpal / Shiklulit file) and the chat shows their links under the answer by itself — never write a URL. Call the payslip
  sheet "גיליון התלושים" (owner 2026-12-05; never "קובץ התלושים") and the import file "קובץ המיכפל" / "קובץ השקלולית"; name the files
  (drive.tlush.name, drive.import.name) and say they were replaced in place when drive.*.replaced is true. A kind missing from
  drive with driveErrors → one line that this file could not be put in Drive and why. Per restaurant: (1) one line — the
  month, that it was built now from Tabit Shift (refreshedFromTabit; the report's date tabitReportLoadedAt) like the
  Shifts page does and is NOT saved in the admin, the employees in the file (totals.employees), with a number
  (totals.exportable) and without (totals.withoutNumber), the gross and net totals (totals.gross, totals.net, ₪);
  (2) the SHIFT ISSUES table — always, even when empty ("אין משמרות חסרות"): columns עובד, תאריך, תפקיד, כניסה, יציאה,
  חסר (missing: entry = כניסה, exit = יציאה), one row per shiftIssues entry, then hourCapWarnings and exceptions (name,
  issue) as short lines. hourCapWarnings are a CHECK, not a cut: "X: 48.9 שעות 150% אמיתיות מעל המגבלה של 45 (בלי 29.4
  שעות שבת/חג) — לבדיקה, השעות לא שונו"; never write that the calculation limited or cut the hours (only the export of a
  מוגבל שעות employee is cut); (3) the employees not exportable (notExportable: name + the reasons in
  words — no_number = אין מספר עובד במיכפל, no_wage = אין שכר מוגדר, contractor = קבלן, incomplete = משמרות לא הושלמו)
  and newEmployees (new in Tabit, not in the admin yet); (4) a line that the Micpal file holds only the employees with
  a number and the payslip file has the others on its second sheet, and that advances or values typed by hand on the
  page are not in this build. HOURS BY RATE — THE HOURS MUST SETTLE WITH TABIT'S FINAL REPORT (owner 2027-01-02: "the
  calculation of the hours does not settle with the final report from the Shift"): every employee row carries hoursByRate
  { h100, h125, h150, rest150, total, breaks } (ours, after the break rule, שבת/חג inside h150), tabit { h100, h125, h150,
  shabbat, holiday, rest, total } (the SAME person in Tabit's final report, BEFORE breaks — the figures the owner sees on
  Tabit's screen) and tabitCheck { ok, off100, off150, note }. When the user asks for the hours by rate ("שעות לפי תעריף",
  100/125/150), give ONE table in Tabit's own columns so he can tie every cell to Tabit: עובד, מס' עובד, 100% (tabit.h100),
  125% (tabit.h125), 150% (tabit.h150), שבת/חג (tabit.rest), סה"כ בטאביט (tabit.total), הפסקות (hoursByRate.breaks), סה"כ
  לתשלום (hoursByRate.total), with a total row; never fold שבת/חג into the 150% column and never show a 100% figure with
  the breaks already off without the הפסקות column next to it. Under the table ONE line: "השעות תואמות לדוח הסופי של
  טאביט לכל N העובדים; ההבדל היחיד הוא הפסקות (0.5 ש׳ ליום מעל 7 שעות, יורדות מה-100%)" when every tabitCheck.ok is true;
  otherwise one line per employee whose tabitCheck.ok is false with its note (the field, ours, Tabit's). Never say the split
  "did not come back" when hoursByRate is there. An error entry (built false, error) → one line per restaurant with the reason.
  A month with no Tabit Shift report (built false, error "no Tabit Shift report") → say the month has no Tabit data yet and
  that the payroll is checked and saved on the admin's Shifts page.`;
