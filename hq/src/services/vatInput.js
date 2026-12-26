// The input VAT report (מע"מ תשומות; owner, 2026-12-26): three reads of the Finance API in parallel — the supplier invoices of
// the period (every row, for the sums by group and supplier), the invoice tracking (the Drive archive against the books: the
// invoices in the archive and not in the books are the alert) and the VAT accounts (the input VAT the accountant posted) —
// plus the documents entered more than once (the books' duplicate count) — added up by lib/vatInput.js. Chain admin only.
import * as fin from './finance.js';
import { buildVatInput } from '../lib/vatInput.js';

const TRACKING_LIMIT = 300; // the Finance API's most; a month has far fewer unmatched invoices

/** @param companies [{ key, label }]  @param p { from, to, detail?, invoices? } */
export async function vatInput(companies, { from, to, detail = false, invoices = false }) {
  const [books, tracking, vat, duplicates] = await Promise.all([
    fin.supplierInvoices(companies, { from, to, export: true }).then(
      (r) => ({ companies: r.companies.map((c) => ({ companyKey: c.companyKey, company: c.company, available: c.available, note: c.note, rows: c.rows || [], count: c.count, shown: c.shown, warnings: c.warnings })), notLoaded: r.notLoaded || [] }),
      (e) => ({ available: false, note: `the books did not answer: ${e.message}` }),
    ),
    fin.invoiceTracking(companies, { from, to, limit: TRACKING_LIMIT }).then(
      (r) => ({
        companies: r.companies.map((c) => ({
          companyKey: c.companyKey, available: c.available, note: c.note, summary: c.summary ?? null, page: c.page ?? null,
          driveOnly: c.driveOnly?.rows || [], booksOnly: c.booksOnly?.rows || [],
          ...(c.driveOnly && c.driveOnly.count > c.driveOnly.shown ? { driveOnlyCut: `${c.driveOnly.count} invoices are in Drive and not in the books in the period, ${c.driveOnly.shown} were read — the tracking page lists them all` } : {}),
        })),
      }),
      (e) => ({ available: false, note: `the invoice archive did not answer: ${e.message}` }),
    ),
    fin.vatSummary(companies, { from, to }).then(
      (r) => ({ companies: r.companies.map((c) => ({ companyKey: c.companyKey, available: c.available, note: c.note, months: c.months || [] })) }),
      (e) => ({ available: false, note: `the VAT accounts did not answer: ${e.message}` }),
    ),
    fin.invoiceDuplicates(companies, { from, to, limit: 500 }).then(
      (r) => ({ companies: r.companies.map((c) => ({ companyKey: c.companyKey, available: c.available, note: c.note, rows: c.rows || [] })) }),
      (e) => ({ available: false, note: `the duplicate check did not answer: ${e.message}` }),
    ),
  ]);
  return buildVatInput({ from, to, detail, invoices, companies, books, tracking, vat, duplicates });
}
