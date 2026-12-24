// The legal timetable (admin/server/modules/legalCalendar.js): the court's hearing list merged with the dated events the AI read
// out of the papers — a newer statement wins, a disagreement is reported; the tasks from the decisions. No Drive, no DB.
// Run: node --test scripts/test_legal_calendar.js
import test from "node:test";
import assert from "node:assert/strict";
import { isoDay, alike, taskKey, caseTimeline, calendar, OFF } from "../admin/server/modules/legalCalendar.js";
import { calendar as archiveCalendar, hearings, keyFacts, caseHead, syncPlan, splitCatalog } from "../admin/server/modules/legalArchive.js";

const DAY = "2026-12-13";
const doc = (id, date, type, events = null, extra = {}) => ({ documentID: id, date, type, detail: "", by: "", kind: "document", attachmentOf: 0, driveId: `drv${id}`, description: type, descriptionSource: "rule", ...(events ? { events } : {}), ...extra });
const ev = (kind, date, what, extra = {}) => ({ kind, date, time: "", what, who: "", status: "set", movedFrom: "", where: "", quote: `… ${date} …`, verified: "written", ...extra });

// a labour case (the names are placeholders): the court list was read on 2026-12-01; a decision of 2026-12-08 (newer) moves the hearing of 21/12 to 11/01 and
// gives the other side a deadline; a decision of 2026-11-20 (older than the list) says a hearing of 30/12 that the list does not have
const labour = {
  caseID: 1, number: "19663-09-25", name: "תובע א' נ' חברה א' ואח'", court: "אזורי לעבודה תל אביב", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik", "moti"],
  sittings: [{ date: "21/12/2026", time: "13:00", type: "דיון מוקדם", status: "נקבע", judge: "השופטת א'", link: "https://zoom.example/1" }, { date: "25/11/2026", time: "13:00", type: "דיון מוקדם", status: "נדחה", judge: "השופטת א'" }, { date: "25/11/2026", time: "13:30", type: "קדם משפט", status: "בוטל", judge: "" }],
  sittingsAt: "2026-12-01T06:00:00Z",
  documents: [
    doc(10, "2026-11-20", "החלטה", [ev("hearing", "2026-12-30", "דיון הוכחות", { time: "09:00", where: "אולם 3" })]),
    doc(11, "2026-12-08", "החלטה", [ev("hearing", "2027-01-11", "דיון מוקדם", { status: "moved", movedFrom: "2026-12-21", time: "10:00" }), ev("deadline", "2026-12-22", "הגשת תשובת הנתבעים", { who: "us" })]),
    doc(12, "2026-12-08", "בקשה", [ev("deadline", "2026-12-22", "תשובת הנתבעים תוגש", { who: "us" })]), // the stamped copy of the same decision: the same task
    doc(13, "2026-12-09", "אישור על הגשת מסמך"),
    doc(14, "2026-12-09", "החלטה", [ev("followup", "2027-02-01", "מעקב — תוצאות הגישור", { who: "court" })], { kind: "attachment" }), // an attachment: not read
  ],
};
// no court list at all (the second owner's archive before 2026-12-13): the papers alone; a later paper cancels what an earlier one set
const appeal2 = {
  caseID: 2, number: "51710-09-26", name: "נאמן נ' משיב ואח'", court: "הארצי לעבודה", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik"], sittings: [], sittingsAt: "",
  documents: [
    doc(20, "2026-10-12", "החלטה", [ev("hearing", "2026-12-20", "דיון להשלמת טיעונים", { time: "09:00" }), ev("deadline", "2026-12-13", "סיכומי המערער", { who: "us" })]),
    doc(21, "2026-11-30", "הודעת מזכירות", [ev("hearing", "2026-12-20", "הדיון מבוטל", { status: "cancelled" })]),
    doc(22, "2026-12-01", "החלטה", [ev("hearing", "2027-02-01", "דיון בערעור", { time: "09:00" })]),
  ],
};
// a closed case with a date ahead in a paper: no task (closed), its hearing is still listed
const closed = { caseID: 3, number: "64015-08-23", name: "x נ' y", court: "c", status: "סגור", downloaded: true, person: "itzik", people: ["itzik"], sittings: [], documents: [doc(30, "2026-12-01", "החלטה", [ev("deadline", "2027-01-05", "תשלום"), ev("hearing", "2027-01-20", "דיון")])] };
// not read for events yet, no court list: the old loose reading of the last decisions' descriptions
const loose = { caseID: 4, number: "47567-02-26", name: "תובע ב' נ' חברה ב'", court: "c", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik"], sittings: [], documents: [doc(40, "2026-10-25", "החלטה", null, { description: "ישיבת ההוכחות נדחתה ליום 14.2.2027 בשעה 10:00.", descriptionSource: "ai" })] };

test("dates and words", () => {
  assert.equal(isoDay("29/03/2027"), "2027-03-29");
  assert.equal(isoDay("1.2.27"), "2027-02-01");
  assert.equal(isoDay("2026-12-01T06:00:00Z"), "2026-12-01");
  assert.equal(isoDay("31/13/2026"), null);
  assert.ok(alike("הגשת תשובת הנתבעים", "תשובת הנתבעים תוגש") >= 0.5);
  assert.ok(alike("הפקדת הסכום שנפסק", "הגשת סיכומים") < 0.5);
  assert.equal(taskKey("1-01-26", 5, "2027-01-01", "הגשת תשובה"), taskKey("1-01-26", 5, "2027-01-01", "הגשת  תשובה!"));
  assert.ok(OFF.test("נדחה") && OFF.test("בוטל") && !OFF.test("נקבע"));
});

test("a newer paper moves a court hearing; an older paper that the court list does not know becomes a check", () => {
  const t = caseTimeline(labour, DAY);
  assert.equal(t.courtAt, "2026-12-01");
  const byDate = Object.fromEntries(t.hearings.map((h) => [h.date, h]));
  assert.equal(byDate["2026-12-21"].status, "נדחה"); // moved by the decision of 8.12 (newer than the list of 1.12)
  assert.equal(byDate["2026-12-21"].movedTo, "2027-01-11");
  assert.equal(byDate["2027-01-11"].source, "paper");
  assert.equal(byDate["2027-01-11"].time, "10:00");
  assert.equal(byDate["2027-01-11"].check, undefined); // the paper is newer than the list — no disagreement
  assert.equal(byDate["2026-12-30"].check, "לא מופיע ביומן בית המשפט"); // set by a paper OLDER than the list, and the list lacks it
  assert.equal(byDate["2026-12-30"].hall, "אולם 3");
  assert.equal(byDate["2026-12-21"].link, "https://zoom.example/1"); // the court's Zoom link travels with the row
  assert.ok(OFF.test("התבטל") && OFF.test("בוטל") && OFF.test("נדחה") && !OFF.test("נקבע") && !OFF.test("התקיים")); // the site's own words
  // the last update got only the past half of the court's list: a check says the future half is an older snapshot
  const half = caseTimeline({ ...labour, sittingsPartial: { half: "past", at: "2026-12-24T00:08:00Z" } }, "2026-12-10");
  assert.equal(half.checks.length, 2);
  assert.match(half.checks[0].why, /הדיונים העתידיים לא נענתה/);
  assert.equal(half.checks[0].date, "2026-12-24");
  assert.deepEqual(t.ahead.map((h) => h.date), ["2026-12-30", "2027-01-11"]);
  assert.equal(t.nextHearing.date, "2026-12-30");
  assert.equal(t.checks.length, 1);
  assert.match(t.checks[0].why, /לא מופיע ביומן/);
  // one task from two papers (the decision and its stamped copy), the attachment's event not read
  assert.equal(t.tasks.length, 1);
  assert.equal(t.tasks[0].what, "הגשת תשובת הנתבעים");
  assert.equal(t.tasks[0].whoHe, "הצד שלנו");
  assert.equal(t.tasks[0].kindHe, "מועד להגשה / לביצוע");
  assert.deepEqual(t.tasks[0].also.map((a) => a.documentID), [12]);
  assert.equal(t.tasks[0].key, taskKey("19663-09-25", 11, "2026-12-22", "הגשת תשובת הנתבעים"));
});

test("without a court list the papers alone decide; a later paper cancels an earlier date", () => {
  const t = caseTimeline(appeal2, DAY);
  const byDate = Object.fromEntries(t.hearings.map((h) => [h.date, h]));
  assert.equal(byDate["2026-12-20"].status, "בוטל");
  assert.equal(byDate["2026-12-20"].papers.length, 2);
  assert.equal(byDate["2027-02-01"].status, "נקבע");
  assert.equal(t.nextHearing.date, "2027-02-01");
  assert.deepEqual(t.tasks.map((x) => [x.date, x.what]), [["2026-12-13", "סיכומי המערער"]]);
  assert.equal(t.checks.length, 0);
  assert.equal(t.hasEvents, true);
});

test("the timetable over the cases: period, cancelled, kind, closed cases have no tasks", () => {
  const all = [labour, appeal2, closed, loose];
  const c = calendar(all, {}, DAY);
  assert.deepEqual(c.hearings.map((h) => [h.date, h.number, h.source]), [["2026-12-30", "19663-09-25", "paper"], ["2027-01-11", "19663-09-25", "paper"], ["2027-01-20", "64015-08-23", "paper"], ["2027-02-01", "51710-09-26", "paper"]]);
  assert.deepEqual(c.tasks.map((x) => [x.date, x.number]), [["2026-12-13", "51710-09-26"], ["2026-12-22", "19663-09-25"]]); // today's task counts; the closed case's deadline does not
  assert.equal(c.checks.length, 1);
  assert.equal(calendar(all, { to: "2026-12-31" }, DAY).hearings.length, 1);
  assert.equal(calendar(all, { cancelled: true, to: "2026-12-31" }, DAY).hearings.length, 3); // + 20/12 cancelled, 21/12 moved
  assert.equal(calendar(all, { kind: "tasks" }, DAY).hearings.length, 0);
  assert.equal(calendar(all, { kind: "hearings" }, DAY).tasks.length, 0);
  const nov = calendar(all, { from: "2026-11-01", to: "2026-11-30", cancelled: true }, DAY).hearings;
  assert.equal(nov.length, 1); // the court list's two rows of 25/11 (moved, cancelled) are one day in the timetable
  assert.deepEqual(nov[0].alsoStatuses, ["בוטל"]);
  assert.equal(c.hearings[0].people.length, 2);
});

test("through the archive: the old loose reading only for a case not read for events, the case heads carry the next task", () => {
  const catalogs = [{ person: "itzik", builtAt: "2026-12-13T00:00:00Z", cases: [labour, appeal2, closed, loose] }];
  const c = archiveCalendar(catalogs, {}, DAY);
  const loose1 = c.hearings.filter((h) => h.source === "decision");
  assert.deepEqual(loose1.map((h) => [h.date, h.number]), [["2027-02-14", "47567-02-26"]]);
  assert.match(loose1[0].text, /נדחתה ליום 14.2.2027/);
  assert.equal(hearings(catalogs, {}, DAY).length, 5);
  assert.equal(hearings(catalogs, { person: "moti" }, DAY).length, 0); // labour names moti in people but sits in itzik's catalog here
  const k = keyFacts(labour, DAY);
  assert.equal(k.hearings.length, 4); // 25/11 (one row), 21/12, 30/12, 11/01
  assert.equal(k.tasks.length, 1);
  assert.equal(k.hasEvents, true);
  assert.deepEqual(k.datesMentioned, []); // the loose reading is off once the papers were read for events
  const h = caseHead(labour, DAY);
  assert.equal(h.nextHearing.date, "2026-12-30");
  assert.equal(h.nextHearing.check, "לא מופיע ביומן בית המשפט");
  assert.equal(h.nextTask.date, "2026-12-22");
  assert.equal(h.tasksAhead, 1);
  assert.equal(h.checks, 1);
  assert.equal(caseHead(loose, DAY).nextDateMentioned.date, "2027-02-14");
});

test("a moved hearing without the old date, a correction, the routine translator line, joined cases", () => {
  // the decision of 25.10 moved the evidence hearing to 14.2 (old date not written); 29.11 moved it to 27.3 and set 5.4; a second
  // decision of 29.11 corrects: the first sitting is 29.3; the summons' translator line is routine
  const evidence = {
    caseID: 5, number: "47567-02-26", name: "תובע ב' נ' חברה ב'", court: "c", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik"], sittings: [],
    documents: [
      doc(50, "2026-09-07", "זימון/ביטול/דחייה למועד דיון", [ev("hearing", "2027-01-03", "דיון לשמיעת הוכחות", { time: "10:00" }), ev("deadline", "2026-12-20", "הגשת בקשה בכתב לתרגום לשפה שאינה עברית (אם נדרש)", { who: "all" })]),
      doc(51, "2026-10-25", "החלטה", [ev("hearing", "2027-02-14", "ישיבת הוכחות (נדחתה)", { status: "moved", time: "10:00" })]),
      doc(52, "2026-11-29", "החלטה", [ev("hearing", "2027-03-27", "דיון הוכחות (נדחה למועד זה)", { status: "moved" }), ev("hearing", "2027-04-05", "דיון הוכחות נוסף")]),
      doc(53, "2026-11-29", "החלטה", [ev("hearing", "2027-03-29", "ישיבה ראשונה (בתיקון להחלטה קודמת)", { quote: "בתיקון להחלטתי לעיל, הישיבה הראשונה תתקיים ביום 29.3.2027." })]),
    ],
  };
  const t = caseTimeline(evidence, DAY);
  const st = Object.fromEntries(t.hearings.map((h) => [h.date, h]));
  assert.equal(st["2027-01-03"].status, "נדחה"); // moved by the decision of 25.10 (same kind, old date not written)
  assert.equal(st["2027-01-03"].movedTo, "2027-02-14");
  assert.equal(st["2027-01-03"].inferred, true);
  assert.equal(st["2027-02-14"].status, "נדחה"); // moved by the decision of 29.11
  assert.equal(st["2027-02-14"].movedTo, "2027-03-27");
  assert.equal(st["2027-03-27"].status, "נדחה"); // corrected the same day to 29.3
  assert.equal(st["2027-03-27"].movedTo, "2027-03-29");
  assert.deepEqual(t.ahead.map((h) => h.date), ["2027-03-29", "2027-04-05"]);
  assert.equal(t.tasks[0].routine, true);
  // joined cases: the same decision (same documentID) filed in two cases → one row, the other case in alsoCases
  const twin = { ...evidence, caseID: 6, number: "48232-02-26", name: "תובע ג' נ' חברה ב'" };
  const c = calendar([evidence, twin], {}, DAY);
  assert.deepEqual(c.hearings.map((h) => [h.date, h.number, (h.alsoCases || []).map((a) => a.number)]), [["2027-03-29", "47567-02-26", ["48232-02-26"]], ["2027-04-05", "47567-02-26", ["48232-02-26"]]]);
  assert.equal(c.tasks.length, 0); // the translator line is routine
  assert.equal(calendar([evidence, twin], { routine: true }, DAY).tasks.length, 1);
  assert.deepEqual(calendar([evidence, twin], { routine: true }, DAY).tasks[0].alsoCases.map((a) => a.number), ["48232-02-26"]);
});

test("a joined case is decided by the lead case's papers too (alsoNumbers)", () => {
  // the lead case holds the decision that moved the hearing; the joined case holds only the summons of the old date
  const lead = { caseID: 7, number: "60135-05-24", name: "תובע ד' נ' חברה ב'", court: "c", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik"], sittings: [], alsoNumbers: ["48232-02-26"],
    documents: [doc(70, "2026-09-10", "פרוטוקול", [ev("hearing", "2027-02-14", "דיון לשמיעת הוכחות", { time: "10:00" })]), doc(71, "2026-11-29", "החלטה", [ev("hearing", "2027-03-27", "דיון הוכחות (נדחה למועד זה)", { status: "moved" })])] };
  const joinedCase = { caseID: 8, number: "48232-02-26", name: "תובע ג' נ' חברה ב'", court: "c", status: "פתוח", downloaded: true, person: "itzik", people: ["itzik"], sittings: [],
    documents: [doc(70, "2026-09-10", "פרוטוקול", [ev("hearing", "2027-02-14", "דיון לשמיעת הוכחות", { time: "10:00" })])] };
  const catalogs = [{ person: "itzik", builtAt: "2026-12-13T00:00:00Z", cases: [lead, joinedCase] }];
  const c = archiveCalendar(catalogs, {}, DAY);
  assert.deepEqual(c.hearings.map((h) => [h.date, h.number, (h.alsoCases || []).map((a) => a.number)]), [["2027-03-27", "60135-05-24", ["48232-02-26"]]]); // 14.2 moved in both, one row
  assert.equal(archiveCalendar(catalogs, { cancelled: true, from: "2027-02-01" }, DAY).hearings.filter((h) => h.date === "2027-02-14").length, 1); // folded too
});

test("the sync plan: a joined case counts the lead case's papers as held", () => {
  const lead = { ...closed, number: "60135-05-24", caseID: 9, alsoNumbers: ["47567-02-26"], documents: [doc(90, "2026-01-01", "החלטה"), doc(91, "2026-01-02", "החלטה")] };
  const split = splitCatalog({ builtAt: "2026-12-13T00:00:00Z", people: ["itzik"], peopleInfo: {}, cases: [{ ...loose, people: ["itzik"] }, { ...lead, people: ["itzik"] }] }, {});
  const plan = syncPlan(split, "itzik");
  assert.deepEqual(plan.cases.find((c) => c.number === "47567-02-26").ids.sort(), [40, 90, 91]);
  assert.deepEqual(plan.cases.find((c) => c.number === "60135-05-24").ids.sort(), [90, 91]);
});
