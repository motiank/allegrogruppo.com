// The input VAT report (מע"מ תשומות; owner, 2026-12-26: "all the expenses from Hashavshevet, compared with the invoice archive;
// notify me about the invoices that are in the archive and not in Hashavshevet; then show the report") — pure, built from data
// already fetched; services/vatInput.js fetches. Tested in test/test_joya_lib.mjs.
//
//   expenses   = every supplier invoice and credit note of the month in the books (with VAT), grouped by the expense group
//                (regular report) and by the supplier (detailed report); the invoice rows only with invoices: true (for the file).
//   inputVat   = the input VAT the accountant POSTED on the input VAT account in that month (vat_summary's inputVat) — the real
//                number. vatIfAll18 = expenses × 18/118 is given as a reference only: not every expense carries VAT.
//   archive    = the Drive archive against the books (the tracking match: the allocation number, else the number's last digits +
//                the date + the sum): the invoices that are IN THE ARCHIVE AND NOT IN THE BOOKS are the alert (notInBooks) —
//                the bookkeeper has not entered them yet, so their VAT is not in the report.
import { r2, VAT_RATE_PCT } from './vatRules.js';
import { monthKeys } from './vatIncome.js';

const monthOf = (d) => String(d || '').slice(0, 7);
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const sum = (rows, pick = (r) => r.amount) => r2(rows.reduce((a, r) => a + (Number(pick(r)) || 0), 0));
const inMonth = (ym) => (r) => monthOf(r.date) === ym;

/** Rows grouped by a key: one row per group, biggest total first; withRows = the rows under each group. */
export function groupRows(rows, keyOf, labelOf, { withRows = false, rowOf = (r) => r } = {}) {
  const map = new Map();
  for (const r of rows) {
    const k = keyOf(r) ?? '?';
    if (!map.has(k)) map.set(k, { ...labelOf(r), count: 0, total: 0, rows: [] });
    const g = map.get(k);
    g.count++;
    g.total += Number(r.amount) || 0;
    if (withRows) g.rows.push(rowOf(r));
  }
  return [...map.values()]
    .map((g) => {
      const out = { ...g, total: r2(g.total) };
      if (withRows) out.invoices = g.rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      delete out.rows;
      return out;
    })
    .sort((a, b) => b.total - a.total);
}

const invoiceRow = (r) => ({ date: r.date, entryDate: r.entryDate ?? null, docNumber: r.docNumber ?? null, type: r.type, amount: r2(r.amount), supplier: r.supplierName ?? null, expense: r.expenseName ?? null, ...(r.allocationNumber ? { allocationNumber: r.allocationNumber } : {}), ...(r.description ? { description: r.description } : {}) });
const archiveRow = (x) => ({ date: x.date, number: x.number, supplier: x.party, total: r2(x.total), ...(x.currency ? { currency: x.currency } : {}), ...(x.allocationNumber ? { allocationNumber: x.allocationNumber } : {}), links: x.links ?? null, driveUrl: x.driveUrl ?? null });

/**
 * @param {object} inputs
 *  from, to      the period (whole months)
 *  detail        true = the detailed report (one row per supplier as well as per expense group)
 *  invoices      true = also every invoice row under its supplier (for the file)
 *  companies     [{ key, label }]
 *  books         { available: false, note } | { companies: [{ companyKey, company, available, note?, rows, count, shown, warnings }], notLoaded? } — supplier_invoices
 *  tracking      { available: false, note } | { companies: [{ companyKey, available, note?, summary, driveOnly, booksOnly, page }] } — invoice_tracking
 *  vat           { available: false, note } | { companies: [{ companyKey, available, note?, months: [{ month, inputVat }] }] } — vat_summary
 *  duplicates    { available: false, note } | { companies: [{ companyKey, available, note?, rows }] } — invoice_duplicates (count > 1 only)
 */
export function buildVatInput({ from, to, detail = false, invoices = false, companies = [], books = null, tracking = null, vat = null, duplicates = null }) {
  const months = monthKeys(from, to);
  const partialOf = (ym) => (`${ym}-01` < from || lastDay(ym) > to ? { partial: true } : {});
  const of = (src, key) => (src?.companies ? src.companies.find((c) => c.companyKey === key) || null : null);
  const unavailable = (src, entry, what, label) => {
    if (!src) return { available: false, note: `${what}: not read` };
    if (!src.companies) return { available: false, note: src.note };
    if (!entry) return { available: false, note: src.notLoaded?.includes(label) ? `no finance data for ${label} yet` : `${what}: no answer for this company` };
    if (!entry.available) return { available: false, note: entry.note };
    return null;
  };

  const totalParts = new Map(months.map((ym) => [ym, { expenses: 0, inputVat: 0, notInBooks: 0, notInBooksCount: 0 }]));
  const out = [];
  for (const co of companies) {
    const bk = of(books, co.key);
    const tr = of(tracking, co.key);
    const vt = of(vat, co.key);
    const du = of(duplicates, co.key);
    const rows = months.map((ym) => {
      // the books
      let booksPart = unavailable(books, bk, 'the books', co.label);
      if (!booksPart) {
        const all = (bk.rows || []).filter(inMonth(ym));
        const credits = all.filter((r) => r.type === 'credit');
        booksPart = {
          available: true,
          count: all.length,
          total: sum(all),
          credits: { count: credits.length, total: sum(credits) },
          byGroup: groupRows(all, (r) => r.expenseGroup ?? r.expenseName ?? '—', (r) => ({ group: r.expenseGroup ?? r.expenseName ?? '—' })),
          ...(detail || invoices ? { suppliers: groupRows(all, (r) => r.accountKey ?? r.supplierName, (r) => ({ supplier: r.supplierName ?? String(r.accountKey), accountKey: r.accountKey ?? null }), { withRows: invoices, rowOf: invoiceRow }) } : {}),
          ...(bk.count != null && bk.shown != null && bk.count > bk.shown ? { cut: `the books hold ${bk.count} supplier invoices in the period, ${bk.shown} were read` } : {}),
          ...(bk.warnings?.length ? { warnings: bk.warnings } : {}),
        };
      }
      // the posted input VAT
      let vatPart = unavailable(vat, vt, 'the VAT accounts', co.label);
      if (!vatPart) {
        const m = (vt.months || []).find((x) => x.month === ym);
        vatPart = { available: true, inputVat: r2(m?.inputVat ?? 0), ...(m?.assetVat ? { assetVat: r2(m.assetVat) } : {}) };
      }
      // the archive against the books
      let archivePart = unavailable(tracking, tr, 'the invoice archive', co.label);
      if (!archivePart) {
        const notInBooks = (tr.driveOnly || []).filter(inMonth(ym)).sort((a, b) => (a.date < b.date ? -1 : 1)).map(archiveRow);
        const booksOnly = (tr.booksOnly || []).filter(inMonth(ym));
        archivePart = {
          available: true,
          alert: notInBooks.length > 0,
          notInBooks: { count: notInBooks.length, total: sum(notInBooks, (x) => x.total), rows: notInBooks },
          booksWithoutFile: { count: booksOnly.length, total: sum(booksOnly, (x) => x.total) },
          ...(months.length === 1 ? { summary: tr.summary ?? null } : {}),
          page: tr.page ?? null,
          ...(tr.driveOnlyCut ? { cut: tr.driveOnlyCut } : {}),
        };
      }
      // the documents entered more than once (by the month of their first entry)
      let dupPart = unavailable(duplicates, du, 'the duplicate check', co.label);
      if (!dupPart) {
        const docs = (du.rows || []).filter((g) => monthOf(g.dates?.[0]) === ym);
        const extra = sum(docs, (g) => g.extra);
        dupPart = {
          available: true, alert: docs.length > 0, documents: docs.length, extraEntries: docs.reduce((a, g) => a + (Number(g.count) || 1) - 1, 0), extraAmount: extra, vatIfAll18OfExtra: r2((extra * VAT_RATE_PCT) / (100 + VAT_RATE_PCT)),
          rows: docs.slice(0, 15).map((g) => ({ supplier: g.partyName, docNumber: g.docNumber, amount: g.amount, count: g.count, dates: g.dates, extra: g.extra })),
          ...(docs.length > 15 ? { cut: `${docs.length} documents entered more than once, 15 shown — invoice_duplicates lists them all` } : {}),
        };
      }
      const expenses = booksPart.available ? booksPart.total : 0;
      const report = {
        expensesWithVat: expenses,
        inputVatPosted: vatPart.available ? vatPart.inputVat : null,
        vatIfAll18: r2((expenses * VAT_RATE_PCT) / (100 + VAT_RATE_PCT)),
        notInBooks: archivePart.available ? archivePart.notInBooks.total : null,
        duplicatesExtra: dupPart.available ? dupPart.extraAmount : null,
      };
      const tp = totalParts.get(ym);
      tp.expenses += expenses;
      tp.inputVat += vatPart.available ? vatPart.inputVat : 0;
      tp.notInBooks += archivePart.available ? archivePart.notInBooks.total : 0;
      tp.notInBooksCount += archivePart.available ? archivePart.notInBooks.count : 0;
      const gaps = [...(booksPart.available ? [] : ['books']), ...(vatPart.available ? [] : ['vat']), ...(archivePart.available ? [] : ['archive'])];
      return { month: ym, ...partialOf(ym), books: booksPart, vat: vatPart, archive: archivePart, duplicates: dupPart, report, ...(gaps.length ? { incomplete: gaps } : {}) };
    });
    out.push({ company: co.label, companyKey: co.key, months: rows });
  }
  return {
    report: 'vat_input',
    period: { from, to },
    detail: Boolean(detail),
    invoices: Boolean(invoices),
    vatRatePct: VAT_RATE_PCT,
    rule: 'input VAT (מע"מ תשומות) = the supplier invoices and credit notes of the month in the books (with VAT), by expense group and, detailed, by supplier; the input VAT the accountant posted (inputVatPosted) is the real VAT number — vatIfAll18 (18/118 of the expenses) is only a reference, not every expense carries VAT; the archive is compared with the books (the allocation number, else the number + the date + the sum): every invoice in the archive and NOT in the books is an alert — it is not in the report yet (owner, 2026-12-26)',
    sources: {
      books: 'the Hashavshevet books (allegro_finance) through the admin Finance API /invoices?side=supplier (supplier invoices ח18 / תצ / ת23 / חק and credit notes) and /vat (the input VAT account)',
      archive: "the invoice agent's Google Drive archive against the books, through the admin Finance API /invoices/tracking",
    },
    companies: out,
    total: months.map((ym) => {
      const t = totalParts.get(ym);
      return { month: ym, ...partialOf(ym), report: { expensesWithVat: r2(t.expenses), inputVatPosted: r2(t.inputVat), vatIfAll18: r2((t.expenses * VAT_RATE_PCT) / (100 + VAT_RATE_PCT)), notInBooks: r2(t.notInBooks), notInBooksCount: t.notInBooksCount } };
    }),
    alert: out.some((c) => c.months.some((m) => m.archive.alert)),
    duplicatesAlert: out.some((c) => c.months.some((m) => m.duplicates.alert)),
    note:
      'ALWAYS say first whether archive.notInBooks has rows (alert true): these invoices are in the Drive archive and not in Hashavshevet — name them (date, number, supplier, total) and say their VAT is missing from the report until they are entered; alert false = the archive and the books agree for the month. ' +
      'books.byGroup = the expenses by expense group (the regular report); books.suppliers = one row per supplier (the detailed report; with invoices true every invoice under its supplier, for the file). ' +
      'report.inputVatPosted = the input VAT the accountant posted that month (the real number); report.vatIfAll18 = 18/118 of the expenses, a reference only. archive.booksWithoutFile = book entries of the month with no file in Drive (not an alert: the file may be on paper). ' +
      'duplicates = the documents entered more than once in the month (the same supplier, number and amount): documents, extraEntries, extraAmount (with VAT) and vatIfAll18OfExtra = the most the posted input VAT is too high by; say it after the archive alert when duplicates.alert is true. ' +
      'incomplete names a source that gave no answer for that month.',
  };
}
