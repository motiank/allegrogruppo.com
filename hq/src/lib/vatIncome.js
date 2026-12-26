// The income-for-VAT report built from data already fetched (owner, 2026-12-26) — pure, tested in test/test_joya_lib.mjs.
// services/vatIncome.js fetches the three sources (Beecomm per restaurant, the invoice archive in Drive, the books) and calls
// buildVatReport. The rules are in lib/vatRules.js.
import { addRow, blankSums, beecommLine, incomeLine, bookGroup, groupByCustomer, isWoltName, r2, VAT_RULE, VAT_RATE_PCT, HEVER_COUNT_PCT } from './vatRules.js';

const monthOf = (d) => String(d || '').slice(0, 7);
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
/** Every month key between two dates, oldest first. */
export function monthKeys(from, to) {
  const out = [];
  let ym = monthOf(from);
  while (ym <= monthOf(to)) {
    out.push(ym);
    const [y, m] = ym.split('-').map(Number);
    ym = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}`;
  }
  return out;
}

const sum = (rows, pick = (r) => r.amount) => r2(rows.reduce((a, r) => a + (Number(pick(r)) || 0), 0));
const inMonth = (ym) => (r) => monthOf(r.date) === ym;

/**
 * @param {object} inputs
 *  from, to            the period (whole months expected)
 *  detail              true = the detailed report (the Writer shows every card brand and חבר in full and after the 20%)
 *  invoices            true = also every invoice row (under its customer; the Wolt invoices with their links) — only when the user asks for the invoices themselves
 *  locations           [{ locationId, name, companyKey, company, active, available, reason?, rows? }] — rows = payments rows in the Z
 *  companies           [{ key, label }] the companies in scope (the locations' companies, and the asked ones)
 *  books               null = not allowed (not the chain admin) | { available: false, note } |
 *                      { companies: [{ companyKey, company, available, note?, rows, count, shown, warnings }], notLoaded? }
 *  wolt                null | { available: false, note } | { companies: [{ companyKey, available, note?, rows }] } — rows = Drive income invoices
 */
export function buildVatReport({ from, to, detail = false, invoices = false, locations = [], companies = [], books = null, wolt = null }) {
  const months = monthKeys(from, to);
  const partialOf = (ym) => (`${ym}-01` < from || lastDay(ym) > to ? { partial: true } : {});
  const booksOf = (key) => (books?.companies ? books.companies.find((c) => c.companyKey === key) || null : null);
  const woltOf = (key) => (wolt?.companies ? wolt.companies.find((c) => c.companyKey === key) || null : null);
  const notAllowed = (x) => (x == null ? { available: false, note: 'the books and the invoice archive are for the chain admin only' } : x.companies ? null : { available: false, note: x.note });

  // every company that has a location in scope or an answer from the books / the archive
  const keys = new Map();
  for (const c of companies) keys.set(c.key, c.label);
  for (const l of locations) if (l.companyKey && !keys.has(l.companyKey)) keys.set(l.companyKey, l.company || l.companyKey);
  if (!keys.size) keys.set(null, '—');

  const totalParts = new Map(months.map((ym) => [ym, { creditCards: 0, heverCounted: 0, cash: 0, wolt: 0, customers: 0 }]));
  const out = [];
  for (const [key, label] of keys) {
    const locs = locations.filter((l) => (l.companyKey ?? null) === key);
    const bk = booksOf(key);
    const wl = woltOf(key);
    const rows = months.map((ym) => {
      // Beecomm
      const m = blankSums();
      const perLoc = [];
      for (const l of locs) {
        if (!l.available) continue;
        const days = new Set();
        for (const r of l.rows || []) {
          if (monthOf(r.date) !== ym) continue;
          days.add(r.date);
          addRow(m, r);
        }
        perLoc.push({ locationId: l.locationId, name: l.name, ...(l.active === false ? { active: false } : {}), daysWithData: days.size });
      }
      const missing = locs.filter((l) => !l.available).map((l) => ({ locationId: l.locationId, name: l.name, reason: l.reason }));
      const beecomm = { available: perLoc.length > 0, ...beecommLine(m), locations: perLoc, ...(missing.length ? { missing } : {}), ...(!locs.length ? { note: 'no restaurant of this company in scope (Beecomm)' } : {}) };

      // Wolt from the archive
      let woltPart = notAllowed(wolt);
      if (!woltPart) {
        if (!wl) woltPart = { available: false, note: 'no answer from the invoice archive for this company' };
        else if (!wl.available) woltPart = { available: false, note: wl.note };
        else {
          const inv = (wl.rows || []).filter(inMonth(ym)).sort((a, b) => (a.date < b.date ? -1 : 1));
          woltPart = { available: true, count: inv.length, total: sum(inv, (r) => r.total), ...(invoices ? { invoices: inv.map((x) => ({ date: x.date, number: x.number, docType: x.docType ?? null, total: r2(x.total), ...(x.currency && x.currency !== 'ILS' ? { currency: x.currency } : {}), party: x.partyName || x.party, ...(x.books ? { books: x.books } : {}), links: x.links ?? null, driveUrl: x.driveUrl ?? null })) } : {}) };
        }
      }

      // the books
      let booksPart = notAllowed(books);
      if (!booksPart) {
        if (!bk) booksPart = { available: false, note: books.notLoaded?.includes(label) ? `no finance data for ${label} yet` : 'no answer from the books for this company' };
        else if (!bk.available) booksPart = { available: false, note: bk.note };
        else {
          const all = (bk.rows || []).filter(inMonth(ym));
          const cust = all.filter((r) => bookGroup(r) === 'customer');
          const reg = all.filter((r) => bookGroup(r) === 'register');
          const wib = all.filter((r) => bookGroup(r) === 'wolt');
          const customers = groupByCustomer(cust, { withInvoices: invoices });
          booksPart = {
            available: true,
            customersTotal: sum(cust),
            customersCount: cust.length,
            customers,
            register: { count: reg.length, total: sum(reg), note: 'the monthly register postings (the Z) — not added: this money is counted through Beecomm' },
            woltInBooks: { count: wib.length, total: sum(wib), note: 'the Wolt income accounts of the books — not added: Wolt is taken from the invoice archive; compare with wolt.total', ...(invoices && wib.length ? { customers: groupByCustomer(wib, { withInvoices: true }) } : {}) },
            ...(bk.count != null && bk.shown != null && bk.count > bk.shown ? { cut: `the books hold ${bk.count} customer invoices in the period, ${bk.shown} were read` } : {}),
            ...(bk.warnings?.length ? { warnings: bk.warnings } : {}),
          };
        }
      }

      // the Wolt sales as Beecomm records them (the Wolt payment type in the Z, gross — before Wolt's commission), kept for the comparison
      const bw = beecomm.ignored.find((x) => isWoltName(x.name)) || null;
      const beecommWolt = bw ? { name: bw.name, amount: bw.amount } : null;

      // no Wolt invoice in the archive for the month (2025: before the invoice agent) → the Wolt income accounts of the books stand in
      if ((!woltPart.available || !woltPart.count) && booksPart.available && booksPart.woltInBooks.count > 0) {
        woltPart = { available: true, count: booksPart.woltInBooks.count, total: booksPart.woltInBooks.total, source: 'books', note: woltPart.available ? 'no Wolt invoice in the archive for this month: the Wolt income accounts of the books are used instead' : `the archive gave no answer (${woltPart.note}): the Wolt income accounts of the books are used instead` };
        booksPart.woltInBooks = { ...booksPart.woltInBooks, usedAsWolt: true, note: 'used as the Wolt line (the archive had no Wolt invoice for this month)' };
      }
      // still nothing (2025: Wolt was posted only as bank receipts) → the Beecomm Wolt payments of the month stand in, out of the ignored list
      if (!woltPart.available || !woltPart.count) {
        const wi = beecomm.ignored.findIndex((x) => isWoltName(x.name));
        if (wi >= 0) {
          const [w] = beecomm.ignored.splice(wi, 1);
          woltPart = { available: true, count: null, total: w.amount, source: 'beecomm', note: `no Wolt invoice in the archive or in the books for this month: the Beecomm Wolt payments (${w.name}) stand in — check them against Wolt's invoices` };
        }
      }
      // Beecomm's Wolt sales next to the Wolt invoices (owner, 2026-12-26: "see the Wolt as it comes from Beecomm and from the
      // accumulated invoices — to see the deduction of Wolt"): deduction = Beecomm − invoiced = Wolt's commission and the rest it kept
      const invoiced = woltPart.available && woltPart.source !== 'beecomm';
      woltPart = {
        ...woltPart,
        beecomm: beecommWolt,
        deduction: beecommWolt && invoiced ? r2(beecommWolt.amount - woltPart.total) : null,
        deductionPct: beecommWolt && invoiced && beecommWolt.amount ? r2(((beecommWolt.amount - woltPart.total) * 100) / beecommWolt.amount) : null,
      };
      const income = incomeLine({ creditCards: beecomm.creditCards, heverCounted: beecomm.heverCounted, cash: beecomm.cash, wolt: woltPart.available ? woltPart.total : 0, customers: booksPart.available ? booksPart.customersTotal : 0 });
      const tp = totalParts.get(ym);
      tp.creditCards += beecomm.creditCards;
      tp.heverCounted += beecomm.heverCounted;
      tp.cash += beecomm.cash;
      tp.wolt += woltPart.available ? woltPart.total : 0;
      tp.customers += booksPart.available ? booksPart.customersTotal : 0;
      const gaps = [...(beecomm.available ? [] : ['beecomm']), ...(woltPart.available ? [] : ['wolt']), ...(booksPart.available ? [] : ['books'])];
      return { month: ym, ...partialOf(ym), beecomm, wolt: woltPart, books: booksPart, income, ...(gaps.length ? { incomplete: gaps } : {}) };
    });
    out.push({ company: label, companyKey: key, months: rows });
  }

  return {
    report: 'vat_report',
    period: { from, to },
    detail: Boolean(detail),
    invoices: Boolean(invoices),
    rule: VAT_RULE,
    vatRatePct: VAT_RATE_PCT,
    heverCountPct: HEVER_COUNT_PCT,
    sources: {
      beecomm: 'Beecomm payments report via Allegro (/beecomm/payments/stored): payments in the Z, paid − refunded (Beecomm "סה״כ", no tips)',
      wolt: "the invoice agent's Google Drive archive (income invoices, customer Wolt), through the admin Finance API /invoices/drive",
      books: 'the Hashavshevet books (allegro_finance) through the admin Finance API /invoices (customer invoices ע and credit notes חז, posted entries)',
    },
    companies: out,
    total: months.map((ym) => ({ month: ym, ...partialOf(ym), income: incomeLine(totalParts.get(ym)) })),
    note:
      'income.total = creditCards + hever (after the 20%) + cash + wolt + customers, WITH VAT; vat = 18/118 of it, beforeVat = total − vat. ' +
      'beecomm.brands = every card brand apart; beecomm.hever = the full חבר amount, heverCounted = the 80% that is income, heverDeduction = the 20%; beecomm.ignored = the other Beecomm payment types and their amounts (not income here — invoiced). beecomm.locations lists every restaurant of the company, a closed one with active false (say "סגור" after its name) — a closed restaurant with days in the month counts like any other. ' +
      'wolt.source books = the archive had no Wolt invoice for the month, so the Wolt income accounts of the books were used; source beecomm = neither had one (2025), so the Beecomm Wolt payments stand in (say so in one line — this money still needs Wolt\'s invoices for the VAT). ' +
      'wolt.beecomm = the Wolt sales as Beecomm records them (the Wolt payment type in the Z, gross, with VAT; null = Beecomm had no Wolt payments that month); wolt.total = the Wolt invoices (what counts as income); wolt.deduction = beecomm − invoices = what Wolt kept (its commission), deductionPct = of the Beecomm amount — the detailed report shows the three together; null when there is nothing to compare. ' +
      'books.customers = the customer invoices grouped by the customer — one row per customer (count, total); the invoice rows themselves are there only when invoices is true. books.register and books.woltInBooks are reported and NOT added. ' +
      'incomplete names a source that gave no answer for that month — the total is then without that part: say so.',
  };
}
