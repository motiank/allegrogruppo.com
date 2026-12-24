// The legal timetable (לוח זמנים משפטי) — pure rules over the legal archive's catalog (owner 2026-12-13: "it is crucial to
// be accurate about when and where discussions are going to take place … extend this page to contain tasks and their
// schedule so we won't miss anything; tasks are generated from decisions in the file").
//
// Two sources, merged per case, the newer statement wins:
//   1. the COURT'S OWN HEARING LIST (`sittings`, read from the court site on every update run; `sittingsAt` = when) — the
//      first source for a hearing's date, hour, kind, status (נקבע / נדחה / בוטל) and judge;
//   2. the DATED EVENTS the AI read out of every decision, protocol and summons (`documents[].events`, ~/legal/_tools/events.mjs:
//      every date was checked against the paper's own text): hearings set / moved / cancelled, deadlines (a party must do
//      something by a date → a TASK), follow-up dates the court set (→ a task to check), other dates.
// A paper newer than the court list snapshot can move or cancel a court hearing; a court list newer than the paper wins, and
// a disagreement is reported in `checks` ("לבדוק") instead of being hidden. Nothing here reads Drive or a DB.
// Tests: node --test scripts/test_legal_calendar.js

const today = () => new Date().toISOString().slice(0, 10);
export const OFF = /בוטל|נדחה|מבוטל/; // a hearing that was cancelled or moved is not ahead

/** "dd/mm/yyyy", "d.m.yy" or an ISO stamp → "YYYY-MM-DD", else null. */
export function isoDay(s) {
  const m = /^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})(?!\d)/.exec(String(s ?? "").trim());
  if (!m) return /^\d{4}-\d{2}-\d{2}/.test(String(s ?? "")) ? String(s).slice(0, 10) : null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const mo = Number(m[2]), d = Number(m[1]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const words = (s) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").split(/\s+/).filter((w) => w.length > 1);
/** How alike two short texts are (0–1): the share of words they have in common. */
export function alike(a, b) {
  const x = new Set(words(a)), y = new Set(words(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / Math.min(x.size, y.size);
}
const hash = (s) => {
  let h = 5381;
  for (const ch of String(s)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h.toString(36);
};
/** The stable key of a task: the case, the paper it comes from, its date and its words (the same after a catalog rebuild). */
export const taskKey = (number, documentID, date, what) => `${number}|${documentID}|${date}|${hash(words(what).join(" "))}`;

const KIND_HE = { deadline: "מועד להגשה / לביצוע", followup: "מעקב של בית המשפט", other: "מועד אחר" };
// the standard line of every summons ("a party that needs a translator asks in writing 14 days before the hearing") is not a task of ours
const ROUTINE = /תרגום|מתורגמן/;
// the kind words of a hearing — a moved hearing that does not name the old date supersedes the earlier hearing of the same kind
const HEARING_KIND = /הוכחות|קדם|מוקדם|טיעונים|הקראה|פישור|גישור|ערעור|מסכם|תזכורת|ישיבה ראשונה/g;
const kindOf = (s) => new Set((String(s ?? "").match(HEARING_KIND) || []).map((w) => (w === "מוקדם" ? "קדם" : w)));
const sameKind = (a, b) => {
  const x = kindOf(a), y = kindOf(b);
  if (!x.size || !y.size) return alike(a, b) >= 0.4;
  for (const w of x) if (y.has(w)) return true;
  return false;
};
const CORRECTION = /בתיקון|תיקון טעות|תיקון החלטה|במקום המועד|חלף המועד/;
const WHO_HE = { us: "הצד שלנו", other: "הצד שכנגד", court: "בית המשפט", all: "שני הצדדים", "": "" };

/**
 * The timetable of one case: every hearing (the court's list merged with the papers), what is ahead, the tasks and the
 * disagreements to check. `day` = today (the first day that counts as ahead).
 * → { hearings, ahead, nextHearing, tasks, checks, courtAt, hasEvents }
 */
export function caseTimeline(c, day = today()) {
  const docs = (c.documents || []).filter((d) => d.kind !== "attachment");
  const courtAt = String(c.sittingsAt || "").slice(0, 10) || null;
  const byDate = new Map();
  const checks = [];
  const check = (date, why, from) => checks.push({ number: c.number, name: c.name, date, why, from });
  // 1. the court's list; the same date can appear twice (a row per change) — a row that is still set wins over a cancelled one
  for (const s of c.sittings || []) {
    const date = isoDay(s.date);
    if (!date) continue;
    const row = { date, time: String(s.time || "").slice(0, 5), type: s.type || "", status: s.status || "", judge: s.judge || "", hall: s.hall || "", ...(s.link ? { link: s.link } : {}), source: "court", papers: [] };
    const prev = byDate.get(date);
    if (!prev) byDate.set(date, row);
    else if (OFF.test(prev.status) && !OFF.test(row.status)) byDate.set(date, { ...row, alsoStatuses: [...(prev.alsoStatuses || []), prev.status] });
    else (prev.alsoStatuses ||= []).push(row.status);
  }
  // the last update got only one of the court's two lists (the site answered 500 to the other, 2026-12-24): the other half is what an
  // earlier update stored — say so, the future half above all (`half` = the half that WAS read)
  if (c.sittingsPartial && c.sittingsPartial.half) {
    const notRead = c.sittingsPartial.half === "past" ? "הדיונים העתידיים" : "הדיונים שעברו";
    check(String(c.sittingsPartial.at || c.sittingsAt || "").slice(0, 10), `יומן בית המשפט: רשימת ${notRead} לא נענתה בעדכון האחרון — מוצגת הרשימה שנשמרה בעדכון קודם`, null);
  }
  // 2. the papers, oldest first: a later paper overrides an earlier one
  const dated = docs.filter((d) => Array.isArray(d.events) && d.events.length).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.documentID - b.documentID));
  const tasks = [];
  for (const d of dated) {
    const from = { documentID: d.documentID, date: d.date, type: d.type, file: d.driveId || null };
    const newer = !courtAt || d.date >= courtAt; // the paper is at least as new as the court's list
    for (const e of d.events) {
      if (!e || !e.date) continue;
      const src = { ...from, quote: e.quote || "" };
      if (e.kind !== "hearing") {
        tasks.push({
          key: taskKey(c.number, d.documentID, e.date, e.what), number: c.number, name: c.name, court: c.court, date: e.date, time: e.time || "", kind: e.kind || "other", kindHe: KIND_HE[e.kind] || KIND_HE.other,
          what: e.what || "", who: e.who || "", whoHe: WHO_HE[e.who] ?? "", where: e.where || "", quote: e.quote || "", from, verified: e.verified || "written",
          ...(ROUTINE.test(`${e.what} ${e.quote}`) ? { routine: true } : {}),
        });
        continue;
      }
      // a hearing moved without the old date written, or a correction ("בתיקון להחלטתי"): the earlier hearing of the same kind that is
      // still set — the latest one before the new date (a correction: the one a paper of the same day set) — is the one that moved
      if ((e.status === "moved" && !e.movedFrom) || (e.status === "set" && CORRECTION.test(`${e.what} ${e.quote}`))) {
        const correction = e.status === "set";
        // a correction names the sitting it corrects loosely ("the first sitting"): any hearing a paper of the same day set, the same kind first
        const olds = [...byDate.values()].filter((r) => r.date !== e.date && !OFF.test(r.status) && (correction ? r.papers.some((p) => p.date === d.date && p.documentID !== d.documentID) : sameKind(r.type, e.what) && r.date < e.date && (r.source === "paper" || newer)));
        const old = olds.sort((a, b) => (correction ? sameKind(b.type, e.what) - sameKind(a.type, e.what) || Math.abs(Date.parse(a.date) - Date.parse(e.date)) - Math.abs(Date.parse(b.date) - Date.parse(e.date)) : a.date < b.date ? 1 : -1))[0];
        if (old) Object.assign(old, { status: "נדחה", movedTo: e.date, inferred: true, papers: [...old.papers, src] });
      }
      if (e.status === "moved" && e.movedFrom && e.movedFrom !== e.date) {
        const old = byDate.get(e.movedFrom);
        if (!old) byDate.set(e.movedFrom, { date: e.movedFrom, time: "", type: e.what || "", status: "נדחה", judge: "", hall: "", source: "paper", movedTo: e.date, papers: [src] });
        else if (!OFF.test(old.status)) {
          if (newer || old.source === "paper") Object.assign(old, { status: "נדחה", movedTo: e.date, papers: [...old.papers, src] });
          else check(e.movedFrom, `לפי ${d.type} מיום ${d.date} הדיון נדחה ל-${e.date}, אבל יומן בית המשפט (${courtAt}) עדיין מראה אותו כקבוע`, src);
        }
      }
      if (e.status === "cancelled") {
        const row = byDate.get(e.date);
        if (!row) byDate.set(e.date, { date: e.date, time: e.time || "", type: e.what || "", status: "בוטל", judge: "", hall: "", source: "paper", papers: [src] });
        else if (!OFF.test(row.status)) {
          if (newer || row.source === "paper") Object.assign(row, { status: "בוטל", papers: [...row.papers, src] });
          else check(e.date, `לפי ${d.type} מיום ${d.date} הדיון בוטל, אבל יומן בית המשפט (${courtAt}) עדיין מראה אותו כקבוע`, src);
        }
        continue;
      }
      // set, or the new date of a moved hearing
      const row = byDate.get(e.date);
      if (!row) {
        byDate.set(e.date, { date: e.date, time: e.time || "", type: e.what || "", status: "נקבע", judge: "", hall: e.where || "", source: "paper", papers: [src], ...(courtAt && courtAt > d.date ? { check: "לא מופיע ביומן בית המשפט" } : {}) });
        if (courtAt && courtAt > d.date) check(e.date, `${d.type} מיום ${d.date} קובע/ת דיון ל-${e.date}, אבל הוא לא מופיע ביומן בית המשפט (${courtAt})`, src);
        continue;
      }
      row.papers.push(src);
      if (!row.time && e.time) row.time = e.time;
      if (!row.type && e.what) row.type = e.what;
      if (!row.hall && e.where) row.hall = e.where;
      if (OFF.test(row.status)) {
        // the list says cancelled / moved, a paper says set again: the newer statement wins
        const lastPaper = row.papers.filter((p) => p.documentID !== d.documentID).map((p) => p.date).sort().pop() || "";
        const rowAt = row.source === "court" ? courtAt || "" : lastPaper;
        if (d.date >= rowAt) Object.assign(row, { status: "נקבע", movedTo: undefined, reset: true });
        else check(e.date, `${d.type} מיום ${d.date} קובע/ת דיון ל-${e.date}, אבל ${row.source === "court" ? `יומן בית המשפט (${courtAt})` : "מסמך מאוחר יותר"} מראה אותו כ${row.status}`, src);
      }
    }
  }
  // the same deadline from two papers (a decision and its stamped copy): one task, the other paper noted
  const merged = [];
  for (const t of tasks) {
    const twin = merged.find((m) => m.date === t.date && m.kind === t.kind && (m.who === t.who || !m.who || !t.who) && alike(m.what, t.what) >= 0.5);
    if (twin) (twin.also ||= []).push({ ...t.from, quote: t.quote });
    else merged.push(t);
  }
  merged.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const hearings = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const ahead = hearings.filter((h) => h.date >= day && !OFF.test(h.status));
  return { hearings, ahead, nextHearing: ahead[0] || null, tasks: merged, checks, courtAt, hasEvents: dated.length > 0 };
}

const inRange = (date, from, to) => date >= from && date <= to;
const caseBase = (c) => ({ number: c.number, name: c.name, court: c.court, caseStatus: c.status, person: c.person, people: c.people || (c.person ? [c.person] : []) });

/**
 * The timetable over the cases given (one row per case number — pass allCases()): the hearings in the period (cancelled
 * ones only with p.cancelled), the tasks of the OPEN cases in the period, and the disagreements to check.
 * p: { from (default today), to, cancelled, kind: "hearings" | "tasks" | null, routine (also the summons' standard translator line) }
 */
export function calendar(cases, p = {}, day = today()) {
  const from = p.from || day, to = p.to || "9999-12-31";
  const hearings = [], tasks = [], checks = [];
  for (const c of cases) {
    if (!c.downloaded) continue;
    const t = caseTimeline(c, from < day ? from : day);
    const base = caseBase(c);
    if (p.kind !== "tasks") for (const h of t.hearings) if (inRange(h.date, from, to) && (p.cancelled || !OFF.test(h.status))) hearings.push({ ...base, ...h });
    if (p.kind !== "hearings" && c.status === "פתוח") for (const x of t.tasks) if (inRange(x.date, from, to) && (p.routine || !x.routine)) tasks.push({ ...base, ...x });
    for (const k of t.checks) if (inRange(k.date, from, to)) checks.push({ ...k, person: c.person });
  }
  const byDay = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.time || "") < (b.time || "") ? -1 : (a.time || "") > (b.time || "") ? 1 : 0);
  checks.sort(byDay);
  return { hearings: joinCases(hearings, (h) => `${h.date}|${h.time}|${h.source}|${h.source === "court" ? `${h.type}|${h.judge}` : h.papers.map((x) => x.documentID).sort().join(",")}`).sort(byDay), tasks: joinCases(tasks, (x) => `${x.from.documentID}|${x.date}|${words(x.what).join(" ")}`).sort(byDay), checks };
}

// Joined cases (the same decision filed in each of them — 47567-02-26 / 48232-02-26 / … on 2026-12-13) give the same hearing or task
// several times: one row, the other case numbers in `alsoCases`. A court row joins only with the same hour, kind and judge.
function joinCases(rows, keyOf) {
  const seen = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const prev = seen.get(k);
    if (!prev) seen.set(k, r);
    else if (prev.number !== r.number) (prev.alsoCases ||= []).push({ number: r.number, name: r.name });
  }
  return [...seen.values()];
}
