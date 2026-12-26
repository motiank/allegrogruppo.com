// The income for VAT (owner, 2026-12-26): three sources fetched here, added up by lib/vatIncome.js with the rules of
// lib/vatRules.js — the Beecomm payments of every restaurant in scope (cards, 80% of חבר, cash), the income invoices to Wolt and
// to תן ביס of the month in the invoice archive (Drive), and every customer invoice of the month in the books (Hashavshevet). The
// books and the archive are for the chain admin only (companies null = not allowed: the Beecomm part still answers). A source that
// fails is reported as not available for its company; the others still answer.
import { payments as sourcePayments } from './source.js';
import * as fin from './finance.js';
import { buildVatReport } from '../lib/vatIncome.js';

// the channels' folders in the archive may be in Hebrew or English; the archive filter is "part of the name"
const CHANNEL_PARTIES = ['wolt', 'וולט', 'תן ביס', '10bis'];

/**
 * @param {object} args
 *  locationIds   the restaurants in scope (Allegro branch ids)
 *  from, to      the period (whole months)
 *  info          Map(locationId → { name, company (label), companyKey, active })
 *  companies     [{ key, label }] the companies whose books and archive to read, or null when the user may not read them
 *  detail        true = the detailed report (every card brand, חבר full and after the 20%)
 *  invoices      true = also the invoice rows (only when the user asks for the invoices themselves)
 */
export async function vatReport({ locationIds, from, to, info = new Map(), companies = null, detail = false, invoices = false }) {
  // the three sources at once (one after the other, one company-month took 20 s)
  const [locations, books, archive] = await Promise.all([
    Promise.all(locationIds.map((loc) => beecommOf(loc, info.get(String(loc)) || {}, from, to))),
    companies ? booksOf(companies, from, to) : null,
    companies ? Promise.all(companies.map((co) => archiveOf(co, from, to))).then((list) => ({ companies: list })) : null,
  ]);
  return buildVatReport({ from, to, detail, invoices, locations, companies: companies || [], books, archive });
}

async function beecommOf(loc, i, from, to) {
  const base = { locationId: loc, name: i.name ?? null, company: i.company ?? null, companyKey: i.companyKey ?? null, active: i.active ?? null };
  try {
    const src = await sourcePayments(loc, from, to);
    return { ...base, available: src.available, ...(src.available ? { rows: src.rows.filter((r) => r.inZ) } : { reason: src.reason }) };
  } catch (e) {
    return { ...base, available: false, reason: `Beecomm did not answer: ${e.message}` };
  }
}

async function booksOf(companies, from, to) {
  try {
    // export: every customer invoice of the period (up to EXPORT_MAX), not the chat's first 100
    const r = await fin.customerInvoices(companies, { from, to, export: true });
    return { companies: r.companies.map((c) => ({ companyKey: c.companyKey, company: c.company, available: c.available, note: c.note, rows: c.rows || [], count: c.count, shown: c.shown, warnings: c.warnings })), notLoaded: r.notLoaded || [] };
  } catch (e) {
    return { available: false, note: `the books did not answer: ${e.message}` };
  }
}

/** The archive's income invoices to the channels (Wolt, תן ביס) of the period — one list, told apart by the party's name in the lib. */
async function archiveOf(co, from, to) {
  try {
    const seen = new Map();
    let note = null;
    const answers = await Promise.all(CHANNEL_PARTIES.map((party) => fin.driveInvoices({ company: co.label, direction: 'income', party, from, to, limit: 300 })));
    for (const r of answers) {
      if (!r.available) {
        note = r.note;
        continue;
      }
      for (const x of r.rows || []) seen.set(x.driveUrl || `${x.party}/${x.number}`, x);
    }
    return note && !seen.size ? { companyKey: co.key, available: false, note } : { companyKey: co.key, available: true, rows: [...seen.values()] };
  } catch (e) {
    return { companyKey: co.key, available: false, note: `the invoice archive did not answer: ${e.message}` };
  }
}
