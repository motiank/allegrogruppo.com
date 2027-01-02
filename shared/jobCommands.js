// The update jobs the chat can start (owner 2027-01-02: "I want to initiate a cron job / update process from the chat, e.g.
// 'אנא עדכן טבלת עובדים מהשיפט'"). One list for the admin (admin/server/modules/jobs.js runs them, Local Data API /jobs/*) and
// for Joya HQ (the chat recognizes a command with matchJobCommand and starts the job through the admin). Pure text + rules.
//
// A command = an update verb (עדכן / רענן / משוך / הרץ / טען / סנכרן …) + the words of one job. The most specific job wins:
// "עדכן טבלת עובדים מהשיפט" → tabit_employees, not tabit_all; "תעדכן את הטאביט" (no specific words) → tabit_all.

export const JOBS = [
  {
    key: "tabit_employees",
    group: "tabit",
    label: "עדכון טבלת העובדים מהשיפט",
    labelEn: "Employees from Tabit Shift",
    what: "רשימת העובדים של טאביט → רשימת העובדים באדמין והטלפונים; מי שהחתים בחודשים האחרונים ואין לו שורה נוסף לטבלת העובדים (בלי שכר ובלי ת\"ז — להשלים בעמוד העובדים); עובד לא פעיל שחזר לטאביט מופעל מחדש.",
    triggers: ["טבלת עובדים", "טבלת העובדים", "עובדים מהשיפט", "עובדים משיפט", "עובדים מטאביט", "רשימת העובדים", "רשימת עובדים", "עובדים חדשים", "employees"],
    params: "branch? (מזהה סניף; ברירת המחדל כל הסניפים)",
    typical: "20–60 שניות",
  },
  {
    key: "tabit_shifts",
    group: "tabit",
    label: "משיכת שעון טאביט (הדוחות המפורטים)",
    labelEn: "Tabit Shift clock reports",
    what: "הדוחות המפורטים של החודש (והקודם עד ה-5 בחודש) מטאביט → tabit_shifts + tabit_shift_reports, כמו הריצה של 06:30.",
    triggers: ["שעון טאביט", "שעון", "משמרות מהשיפט", "משמרות מטאביט", "משמרות", "דוחות מטאביט", "דוח מפורט", "נוכחות", "החתמות", "shifts", "attendance", "clock"],
    params: "month? (YYYY-MM), branch?",
    typical: "1–3 דקות",
  },
  {
    key: "tabit_rota",
    group: "tabit",
    label: "סידור העבודה מטאביט",
    labelEn: "Tabit work plan (rota)",
    what: "סידור העבודה של השבוע הנוכחי והבא מטאביט → tabit_rota (ימים שעברו נשמרים כפי שתוכננו).",
    triggers: ["סידור עבודה", "סידור העבודה", "סידור", "rota", "work plan"],
    params: "weekStart? (יום ראשון, YYYY-MM-DD), branch?",
    typical: "עד דקה",
  },
  {
    key: "tabit_all",
    group: "tabit",
    label: "כל עדכוני טאביט (שעון, עובדים, סידור)",
    labelEn: "Every Tabit update",
    what: "הריצה המלאה של 06:30: שעון → עובדים → סידור עבודה.",
    triggers: ["טאביט", "שיפט", "tabit", "shift"],
    generic: true, // only when no specific job matched
    params: "—",
    typical: "2–4 דקות",
  },
  {
    key: "beecomm",
    group: "beecomm",
    label: "טעינת ביקום (מכירות)",
    labelEn: "Beecomm load",
    what: "הטעינה הלילית של ביקום מהיום האחרון שנטען עד אתמול (על השרת; כבוי כשביקום חוסם את כתובת השרת — אז דרך התוסף בדפדפן).",
    triggers: ["ביקום", "beecomm", "מכירות", "קופות"],
    params: "—",
    typical: "1–5 דקות",
  },
  {
    key: "drive_invoices",
    group: "drive",
    label: "בדיקת חשבוניות הדרייב מול הספרים",
    labelEn: "Drive invoices against the books",
    what: "כל חשבונית בארכיון הדרייב נבדקת מול חשבשבת והדגל נכתב חזרה לדרייב (הריצה של 06:45).",
    triggers: ["חשבוניות הדרייב", "חשבוניות מהדרייב", "חשבוניות בדרייב", "חשבוניות מול הספרים", "ארכיון החשבוניות", "drive invoices", "invoice check"],
    params: "—",
    typical: "1–3 דקות",
  },
];

export const UPDATE_VERBS =
  /(?:^|[\s,.!?:;"'()\-])(?:עדכן|תעדכן|עדכני|עדכון|לעדכן|רענן|תרענן|ריענון|לרענן|משוך|תמשוך|משיכה|למשוך|הרץ|תריץ|הרצה|להריץ|הפעל|תפעיל|הפעלה|להפעיל|טען|תטען|טעינה|לטעון|סנכרן|תסנכרן|סנכרון|לסנכרן|תביא|תקרא|update|refresh|run|sync|fetch|load|pull|start)(?=$|[\s,.!?:;"'()\-]|[֐-׿])/i;

const STATUS_WORDS = /(?:מה\s+)?(?:מצב|סטטוס|התקדמות|איפה עומד|נגמר|הסתיים|הסתיימה|סיים|עדיין רץ|status|progress|finished|done)/i;
const JOB_NOUNS = /(?:עדכון|העדכון|ריצה|הריצה|משיכה|המשיכה|טעינה|הטעינה|הסנכרון|סנכרון|ג'וב|job|update|run|sync)/i;
const LIST_WORDS = /(?:אילו|איזה|אלו|מה)\s+(?:עדכונים|ריצות|ג'ובים|תהליכי עדכון|jobs|updates)|(?:עדכונים|ריצות|ג'ובים)\s+(?:אפשר|ניתן|יש)|(?:what|which)\s+(?:jobs|updates)/i;

const norm = (s) => String(s || "").replace(/[‎‏]/g, "").replace(/\s+/g, " ").trim();
// a Hebrew word may carry a prefix (ה, מ, ב, ל, ו, ש, מה, וה…): "מהשיפט" holds "שיפט", "הטבלה" holds "טבלה"
const has = (text, phrase) => {
  const words = phrase.split(" ");
  const re = new RegExp(`(?:^|[\\s,.!?:;"'()\\-])(?:[והבלכמש]{0,2})${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+(?:[והבלכמש]{0,2})")}`, "i");
  return re.test(text);
};

const HEBREW_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
/** "2026-12" / "12/2026" / "דצמבר" / "דצמבר 2026" in the text → "YYYY-MM" (a month name without a year = the latest such month
 *  not after `now`). */
export const monthInText = (text, now = new Date()) => {
  const t = norm(text);
  let m = t.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (m) return `${m[1]}-${m[2]}`;
  m = t.match(/\b(0?[1-9]|1[0-2])\/(20\d{2})\b/);
  if (m) return `${m[2]}-${String(m[1]).padStart(2, "0")}`;
  for (let i = 0; i < 12; i += 1) {
    const re = new RegExp(`(?:^|[\\s,.!?:;"'()\\-])(?:[והבלכמש]{0,2})${HEBREW_MONTHS[i]}(?:\\s+(20\\d{2}))?(?=$|[\\s,.!?:;"'()\\-])`);
    const hit = t.match(re);
    if (!hit) continue;
    if (hit[1]) return `${hit[1]}-${String(i + 1).padStart(2, "0")}`;
    let y = now.getFullYear();
    if (i + 1 > now.getMonth() + 1) y -= 1;
    return `${y}-${String(i + 1).padStart(2, "0")}`;
  }
  return null;
};

/**
 * Is this chat message a command to run one of the jobs? → { kind: "run", job, params: { month? } } — the job with the longest
 * matching trigger; a generic job (tabit_all) only when nothing specific matched. A status question ("מה מצב העדכון?") →
 * { kind: "status", job | null }; "אילו עדכונים אפשר להריץ" → { kind: "list" }. Anything else → null.
 */
export const matchJobCommand = (text, jobs = JOBS, now = new Date()) => {
  const t = norm(text);
  if (!t || t.length > 300) return null;
  if (LIST_WORDS.test(t)) return { kind: "list" };
  let best = null;
  for (const job of jobs) {
    for (const trig of job.triggers || []) {
      if (!has(t, trig)) continue;
      const score = (job.generic ? 0 : 1000) + trig.length;
      if (!best || score > best.score) best = { job, trig, score };
    }
  }
  // a status question first: "מה מצב העדכון", "מה הסטטוס של עדכון העובדים מהשיפט" (the noun עדכון is also an update word)
  if (STATUS_WORDS.test(t) && (JOB_NOUNS.test(t) || best)) return { kind: "status", job: best ? best.job : null };
  if (!best || !UPDATE_VERBS.test(t)) return null;
  const month = monthInText(t, now);
  return { kind: "run", job: best.job, params: month && /month/.test(best.job.params || "") ? { month } : {} };
};
