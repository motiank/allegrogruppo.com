// The sources line under an answer (owner 2026-12-31: "the sources and their dates sit in raw JSON under a developer badge"): one
// short Hebrew (or English) name per source the answer's calculations read, with the period of the data. Pure: from the request's
// stored calcs (calc name → its group, lib/calcGroups.js; the result's period or the params' dates).
import { groupOf } from './calcGroups.js';

const NAMES = {
  he: { performance: 'Beecomm (קופה)', cards: 'Beecomm (תשלומים)', bank: 'קובץ הבנק', manpower: 'Tabit (שעונים)', stock: 'רשימות ההזמנה', finance: 'חשבשבת (הספרים)', legal: 'הארכיון המשפטי', payments: 'תשלומים מתוכננים', general: 'Joya' },
  en: { performance: 'Beecomm (register)', cards: 'Beecomm (payments)', bank: 'the bank file', manpower: 'Tabit (clocks)', stock: 'order lists', finance: 'Hashavshevet (books)', legal: 'the legal archive', payments: 'planned payments', general: 'Joya' },
};
// calcs whose source is not their group's default
const SPECIAL = {
  he: { missing_invoices: 'ארכיון החשבוניות בדרייב מול חשבשבת', drive_invoices: 'ארכיון החשבוניות בדרייב', latest_invoices: 'ארכיון החשבוניות בדרייב', invoice_tracking: 'ארכיון החשבוניות בדרייב מול חשבשבת', cheque_archive: 'ארכיון השיקים הסרוקים', priority_cheques: 'קובץ השיקים של פריוריטי', vat_report: 'Beecomm + ארכיון החשבוניות + חשבשבת', vat_statement: 'Beecomm + ארכיון החשבוניות + חשבשבת', vat_input: 'חשבשבת + ארכיון החשבוניות', cards_vs_bank: 'Beecomm מול קובץ הבנק', sales_vs_books: 'Beecomm מול חשבשבת', payroll_files: 'Tabit → בניית השכר', staff_changes: 'Tabit (שעונים)', employee_number: 'מיכפל / שקלולית' },
  en: { missing_invoices: 'Drive invoice archive vs Hashavshevet', drive_invoices: 'Drive invoice archive', latest_invoices: 'Drive invoice archive', invoice_tracking: 'Drive invoice archive vs Hashavshevet', cheque_archive: 'scanned cheques archive', priority_cheques: 'Priority cheque file', vat_report: 'Beecomm + invoice archive + Hashavshevet', vat_statement: 'Beecomm + invoice archive + Hashavshevet', vat_input: 'Hashavshevet + invoice archive', cards_vs_bank: 'Beecomm vs the bank file', sales_vs_books: 'Beecomm vs Hashavshevet', payroll_files: 'Tabit → payroll build', staff_changes: 'Tabit (clocks)', employee_number: 'Micpal / Shiklulit' },
};

const day = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  return m ? `${Number(m[3])}.${Number(m[2])}.${m[1]}` : null;
};
const month = (d) => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(d || ''));
  return m ? `${Number(m[2])}/${m[1]}` : null;
};
/** The period of one calc, as the user reads it: "1.11.2026–30.11.2026", "11/2026", or null. */
export function periodText(c) {
  const p = c?.result?.period || {};
  const from = p.from ?? c?.params?.from ?? null;
  const to = p.to ?? c?.params?.to ?? null;
  if (from && to) return day(from) === day(to) ? day(from) : `${day(from) || from}–${day(to) || to}`;
  if (from) return `${day(from) || from}–`;
  if (p.month || c?.params?.month) return month(p.month || c.params.month) || String(p.month || c.params.month);
  if (p.asOf || c?.params?.asOf) return day(p.asOf || c.params.asOf);
  return null;
}

/**
 * @param {Array<{ calc, params?, result?, error? }>} calcs  the request's stored calculations
 * @returns {Array<{ name: string, periods: string[] }>} one entry per source, in the order met
 */
export function sourcesOf(calcs, lang = 'he') {
  const l = lang === 'en' ? 'en' : 'he';
  const out = new Map();
  for (const c of calcs || []) {
    if (!c?.calc || c.error) continue;
    const name = SPECIAL[l][c.calc] || NAMES[l][groupOf(c.calc)] || NAMES[l].general;
    const e = out.get(name) || { name, periods: [] };
    const per = periodText(c);
    if (per && !e.periods.includes(per)) e.periods.push(per);
    out.set(name, e);
  }
  return [...out.values()];
}

/** The footer as one line: "Beecomm (קופה) · 1.11.2026–30.11.2026 | חשבשבת (הספרים) · 11/2026". */
export const sourcesLine = (calcs, lang = 'he') => sourcesOf(calcs, lang).map((s) => (s.periods.length ? `${s.name} · ${s.periods.join(', ')}` : s.name)).join(' | ');
