// The income-for-VAT report built from data already fetched (owner, 2026-12-26) — pure, tested in test/test_joya_lib.mjs.
// services/vatIncome.js fetches the three sources (Beecomm per restaurant, the invoice archive in Drive, the books) and calls
// buildVatReport. The rules are in lib/vatRules.js.
//
// Wolt and תן ביס (owner, 2026-12-26 evening): "first pick all the income invoices for those customers, then check the archive for
// any invoices that are missing from the books and add those; in 10bis only: if there are no income invoices and no archive
// invoice — just use the numbers from Beecomm". channelLine() below does that per channel and month.
import { addRow, blankSums, beecommLine, incomeLine, bookGroup, groupByCustomer, isWoltName, isTenbisName, r2, VAT_RULE, VAT_RATE_PCT, HEVER_COUNT_PCT } from './vatRules.js';
import { lastDigitsFit, allocationKey } from '../../../shared/invoiceTracking.js';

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
const SUM_TOLERANCE = 0.05;

/** The two delivery channels that have their own line. beecommFallback: the Beecomm payments stand in when both sources are empty. */
export const CHANNELS = [
  { key: 'wolt', label: 'Wolt', is: isWoltName, beecommFallback: false },
  { key: 'tenbis', label: 'תן ביס', is: isTenbisName, beecommFallback: true },
];

const archiveInvoice = (x) => ({ date: x.date, number: x.number, docType: x.docType ?? null, total: r2(x.total), ...(x.currency && x.currency !== 'ILS' ? { currency: x.currency } : {}), party: x.partyName || x.party, ...(x.allocationNumber ? { allocationNumber: x.allocationNumber } : {}), ...(x.books ? { books: x.books } : {}), links: x.links ?? null, driveUrl: x.driveUrl ?? null });

/**
 * The books' rows of a channel with the exact repeats counted once: the same account, day, amount and description posted twice
 * (seen in November 2026: every Wolt posting twice, once with a document number and once with 0) — for the bookkeeper, named.
 */
function dedupe(rows) {
  const seen = new Set();
  const kept = [];
  const repeats = [];
  for (const r of rows) {
    const k = `${r.accountKey ?? r.customerName}|${r.date}|${r2(r.amount)}|${r.description ?? ''}`;
    if (seen.has(k)) {
      repeats.push({ date: r.date, customer: r.customerName, amount: r2(r.amount), ...(r.description ? { description: r.description } : {}) });
      continue;
    }
    seen.add(k);
    kept.push(r);
  }
  return { kept, repeats };
}

/**
 * The archive invoices of a channel against its rows in the books, the tracking page's way: the allocation number, else the
 * number (3+ last digits equal) + the same date + the same sum. Returns the archive rows with no match (= missing from the books).
 */
export function archiveNotInBooks(archiveRows, bookRows) {
  const used = new Set();
  const sameSum = (a, b) => Math.abs(r2(a.total) - r2(b.amount)) <= SUM_TOLERANCE + 1e-9;
  const match = (a) => {
    const ak = allocationKey(a.allocationNumber);
    if (ak) {
      const i = bookRows.findIndex((b, bi) => !used.has(bi) && allocationKey(b.allocationNumber) === ak);
      if (i >= 0) return i;
    }
    return bookRows.findIndex((b, bi) => !used.has(bi) && b.date === a.date && sameSum(a, b) && lastDigitsFit(a.number, b.docNumber));
  };
  const missing = [];
  let matched = 0;
  for (const a of archiveRows) {
    const i = match(a);
    if (i >= 0) {
      used.add(i);
      matched++;
    } else missing.push(a);
  }
  return { missing, matched };
}

/**
 * One channel's line of one month.
 *  ch           the channel (CHANNELS)
 *  bookRows     the books' rows of the channel in the month (null = the books gave nothing: not allowed / not available)
 *  archiveRows  the archive's invoices of the channel in the month (null = the archive gave nothing)
 *  beecomm      the month's Beecomm part (its ignored list holds the channel's payments; the fallback takes them out of it)
 *  notes        { books, archive } the reasons when a source gave nothing
 *  invoices     true = the invoice rows too
 */
export function channelLine(ch, { bookRows, archiveRows, beecomm, notes = {}, invoices = false }) {
  // every Beecomm payment type of the channel (2025 had both "תן ביס" and "תנביס משלוחים"), as one amount
  const bTypes = beecomm.ignored.filter((x) => ch.is(x.name));
  const beecommPart = bTypes.length ? { name: bTypes.map((x) => x.name).join(' + '), amount: r2(bTypes.reduce((a, x) => a + x.amount, 0)) } : null;

  // 1. the books: every invoice of the channel (its customer accounts and its income accounts), exact repeats once
  const { kept, repeats } = dedupe(bookRows || []);
  const summaryPostings = kept.length > 0 && kept.every((r) => r.kind === 'register');
  const books = {
    available: bookRows != null,
    ...(bookRows == null ? { note: notes.books } : {}),
    count: kept.length,
    total: sum(kept),
    ...(summaryPostings ? { summaryPostings: true } : {}),
    ...(repeats.length ? { repeats: { count: repeats.length, total: sum(repeats), rows: repeats } } : {}),
    ...(invoices && kept.length ? { customers: groupByCustomer(kept, { withInvoices: true }) } : {}),
  };

  // 2. the archive: the channel's invoices of the month; those with no match in the books are added
  let archive;
  if (archiveRows == null) archive = { available: false, note: notes.archive, count: 0, total: 0, matched: 0, missing: { count: 0, total: 0 } };
  else {
    const inv = [...archiveRows].sort((a, b) => (a.date < b.date ? -1 : 1));
    let { missing, matched } = archiveNotInBooks(inv, kept);
    const archiveTotal = sum(inv, (r) => r.total);
    let note = null;
    let missingPart = { count: missing.length, total: sum(missing, (r) => r.total), ...(invoices ? { invoices: missing.map(archiveInvoice) } : {}) };
    if (summaryPostings && inv.length) {
      // the books hold the channel as monthly summary postings (one line per restaurant), not invoice by invoice: no archive invoice can be
      // matched or found missing one by one — so the part of the archive total above the books' total is what is missing from the books
      // (owner, 2026-12-27: the November 2026 report kept the books' 207,818 while the archive held 284,226 — "it did not sum the Wolt
      // from the archive"); the archive below the books adds nothing (the gap is then negative, for the bookkeeper)
      const above = r2(Math.max(0, archiveTotal - books.total));
      const postings = `${kept.length} posting${kept.length === 1 ? '' : 's'}`;
      const invs = `${inv.length} archive invoice${inv.length === 1 ? '' : 's'}`;
      note = above > 0
        ? `the books post ${ch.label} as a monthly summary (${postings}), not invoice by invoice: the ${invs} cannot be matched one by one, so the part of the archive total above the books' total (${archiveTotal} − ${books.total} = ${above}) is added as missing from the books`
        : `the books post ${ch.label} as a monthly summary (${postings}), not invoice by invoice: the ${invs} cannot be matched one by one, and the archive total (${archiveTotal}) is not above the books' total (${books.total}) — nothing is added`;
      matched = 0;
      missingPart = { count: null, total: above, byTotals: true };
    }
    archive = {
      available: true,
      count: inv.length,
      total: archiveTotal,
      matched,
      missing: missingPart,
      ...(note ? { note } : {}),
      ...(invoices ? { invoices: inv.map(archiveInvoice) } : {}),
    };
  }

  // 3. the line: the books + the archive's missing; תן ביס only — nothing in either → Beecomm
  let source, total, count, note;
  const added = archive.missing.byTotals ? archive.missing.total > 0 : archive.missing.count > 0;
  if (books.count || added) {
    total = r2(books.total + archive.missing.total);
    count = archive.missing.byTotals ? books.count : books.count + archive.missing.count;
    source = books.count && added ? 'books+archive' : books.count ? 'books' : 'archive';
    note = !added ? null
      : archive.missing.byTotals ? `the archive's ${archive.total} is above the books' monthly summary of ${books.total}: the difference (${archive.missing.total}) is added as missing from the books`
      : `${archive.missing.count} archive invoice${archive.missing.count === 1 ? '' : 's'} missing from the books (${archive.missing.total}) added to the books' ${books.total}`;
  } else if (ch.beecommFallback && beecommPart) {
    beecomm.ignored = beecomm.ignored.filter((x) => !bTypes.includes(x));
    total = beecommPart.amount;
    count = null;
    source = 'beecomm';
    note = `no ${ch.label} invoice in the books or in the archive this month: the Beecomm ${ch.label} payments stand in (owner's rule for תן ביס)`;
  } else {
    total = 0;
    count = 0;
    source = 'none';
    note = `no ${ch.label} invoice in the books or in the archive this month: the line is 0${beecommPart ? ` — Beecomm has ${ch.label} payments of ${beecommPart.amount}: the invoices are missing` : ''}`;
  }
  const available = books.available || archive.available;
  const invoiced = source !== 'beecomm' && source !== 'none';
  const gap = archive.available && books.count && archive.count && (summaryPostings || !archive.missing.count) ? r2(archive.total - books.total) : null;
  // summaryPostings: the gap is what was added (or, below 0, what the archive lacks) — kept for the bookkeeper's view
  return {
    available,
    total,
    count,
    source,
    ...(note ? { note } : {}),
    books,
    archive,
    ...(gap != null ? { gapArchiveMinusBooks: gap } : {}),
    beecomm: beecommPart,
    deduction: beecommPart && invoiced ? r2(beecommPart.amount - total) : null,
    deductionPct: beecommPart && invoiced && beecommPart.amount ? r2(((beecommPart.amount - total) * 100) / beecommPart.amount) : null,
  };
}

/**
 * @param {object} inputs
 *  from, to            the period (whole months expected)
 *  detail              true = the detailed report (the Writer shows every card brand, חבר in full and after the 20%, the channels three ways)
 *  invoices            true = also every invoice row (under its customer; the channels' invoices with their links) — only when the user asks for the invoices themselves
 *  locations           [{ locationId, name, companyKey, company, active, available, reason?, rows? }] — rows = payments rows in the Z
 *  companies           [{ key, label }] the companies in scope (the locations' companies, and the asked ones)
 *  books               null = not allowed (not the chain admin) | { available: false, note } |
 *                      { companies: [{ companyKey, company, available, note?, rows, count, shown, warnings }], notLoaded? }
 *  archive             null | { available: false, note } | { companies: [{ companyKey, available, note?, rows }] } — rows = the Drive income
 *                      invoices of the channels (Wolt, תן ביס), told apart here by the party's name
 */
export function buildVatReport({ from, to, detail = false, invoices = false, locations = [], companies = [], books = null, archive = null }) {
  const months = monthKeys(from, to);
  const partialOf = (ym) => (`${ym}-01` < from || lastDay(ym) > to ? { partial: true } : {});
  const booksOf = (key) => (books?.companies ? books.companies.find((c) => c.companyKey === key) || null : null);
  const archiveOf = (key) => (archive?.companies ? archive.companies.find((c) => c.companyKey === key) || null : null);
  const notAllowed = (x) => (x == null ? { available: false, note: 'the books and the invoice archive are for the chain admin only' } : x.companies ? null : { available: false, note: x.note });

  // every company that has a location in scope or an answer from the books / the archive
  const keys = new Map();
  for (const c of companies) keys.set(c.key, c.label);
  for (const l of locations) if (l.companyKey && !keys.has(l.companyKey)) keys.set(l.companyKey, l.company || l.companyKey);
  if (!keys.size) keys.set(null, '—');

  const totalParts = new Map(months.map((ym) => [ym, { creditCards: 0, heverCounted: 0, cash: 0, wolt: 0, tenbis: 0, customers: 0 }]));
  const out = [];
  for (const [key, label] of keys) {
    const locs = locations.filter((l) => (l.companyKey ?? null) === key);
    const bk = booksOf(key);
    const ar = archiveOf(key);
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

      // the archive (the channels' invoices)
      let archivePart = notAllowed(archive);
      if (!archivePart) {
        if (!ar) archivePart = { available: false, note: 'no answer from the invoice archive for this company' };
        else if (!ar.available) archivePart = { available: false, note: ar.note };
        else archivePart = { available: true, rows: (ar.rows || []).filter(inMonth(ym)) };
      }

      // the books
      let booksPart = notAllowed(books);
      let bookRows = null;
      if (!booksPart) {
        if (!bk) booksPart = { available: false, note: books.notLoaded?.includes(label) ? `no finance data for ${label} yet` : 'no answer from the books for this company' };
        else if (!bk.available) booksPart = { available: false, note: bk.note };
        else {
          bookRows = (bk.rows || []).filter(inMonth(ym));
          const cust = bookRows.filter((r) => bookGroup(r) === 'customer');
          const reg = bookRows.filter((r) => bookGroup(r) === 'register');
          booksPart = {
            available: true,
            customersTotal: sum(cust),
            customersCount: cust.length,
            customers: groupByCustomer(cust, { withInvoices: invoices }),
            register: { count: reg.length, total: sum(reg), note: 'the monthly register postings (the Z) — not added: this money is counted through Beecomm' },
            ...(bk.count != null && bk.shown != null && bk.count > bk.shown ? { cut: `the books hold ${bk.count} customer invoices in the period, ${bk.shown} were read` } : {}),
            ...(bk.warnings?.length ? { warnings: bk.warnings } : {}),
          };
        }
      }

      // the two channels: the books' invoices + the archive's missing ones; תן ביס falls back to Beecomm
      const channels = {};
      for (const ch of CHANNELS) {
        channels[ch.key] = channelLine(ch, {
          bookRows: bookRows ? bookRows.filter((r) => bookGroup(r) === ch.key) : null,
          archiveRows: archivePart.available ? archivePart.rows.filter((x) => ch.is(x.partyName) || ch.is(x.party)) : null,
          beecomm,
          notes: { books: booksPart.available ? null : booksPart.note, archive: archivePart.available ? null : archivePart.note },
          invoices,
        });
      }
      const income = incomeLine({ creditCards: beecomm.creditCards, heverCounted: beecomm.heverCounted, cash: beecomm.cash, wolt: channels.wolt.total, tenbis: channels.tenbis.total, customers: booksPart.available ? booksPart.customersTotal : 0 });
      const tp = totalParts.get(ym);
      tp.creditCards += beecomm.creditCards;
      tp.heverCounted += beecomm.heverCounted;
      tp.cash += beecomm.cash;
      tp.wolt += channels.wolt.total;
      tp.tenbis += channels.tenbis.total;
      tp.customers += booksPart.available ? booksPart.customersTotal : 0;
      const gaps = [...(beecomm.available ? [] : ['beecomm']), ...(booksPart.available ? [] : ['books']), ...(archivePart.available ? [] : ['archive'])];
      return { month: ym, ...partialOf(ym), beecomm, wolt: channels.wolt, tenbis: channels.tenbis, books: booksPart, ...(archivePart.available ? {} : { archive: { available: false, note: archivePart.note } }), income, ...(gaps.length ? { incomplete: gaps } : {}) };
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
      archive: "the invoice agent's Google Drive archive (income invoices to Wolt and to תן ביס), through the admin Finance API /invoices/drive",
      books: 'the Hashavshevet books (allegro_finance) through the admin Finance API /invoices (customer invoices ע and credit notes חז, posted entries)',
    },
    companies: out,
    total: months.map((ym) => ({ month: ym, ...partialOf(ym), income: incomeLine(totalParts.get(ym)) })),
    note:
      'income.total = creditCards + hever (after the 20%) + cash + wolt + tenbis + customers, WITH VAT; vat = 18/118 of it, beforeVat = total − vat. ' +
      'beecomm.brands = every card brand apart; beecomm.hever = the full חבר amount, heverCounted = the 80% that is income, heverDeduction = the 20%; beecomm.ignored = the other Beecomm payment types and their amounts (not income here — invoiced). beecomm.locations lists every restaurant of the company, a closed one with active false (say "סגור" after its name) — a closed restaurant with days in the month counts like any other. ' +
      "wolt / tenbis (the owner's rule, 2026-12-26) = books.total (every invoice of the channel in the books, exact repeats counted once — books.repeats names them for the bookkeeper) + archive.missing.total (the archive invoices with no match in the books: allocation number, else number + date + sum); source books / archive / books+archive. books.summaryPostings = the books post the channel as a monthly summary, so no archive invoice can be matched one by one: the part of the archive total above the books' total is added instead (archive.missing.byTotals true, missing.count null, missing.total = the difference, 0 when the archive is not above the books; archive.note says so) — show gapArchiveMinusBooks (archive − books) for the bookkeeper. " +
      'source beecomm (תן ביס only) = no invoice in the books or the archive, the Beecomm תן ביס payments stand in (say so). source none (Wolt) = no invoice anywhere, the line is 0 — say so and name the Beecomm Wolt amount (wolt.beecomm). ' +
      "wolt.beecomm / tenbis.beecomm = the channel's sales as Beecomm records them (gross, with VAT; null = none that month); deduction = beecomm − the line, deductionPct of the Beecomm amount = what the channel kept — the detailed report shows Beecomm, the books, the archive and the deduction together; null when there is nothing to compare. " +
      'books.customers = the other customer invoices grouped by the customer — one row per customer (count, total); the invoice rows themselves are there only when invoices is true. books.register is reported and NOT added. ' +
      'incomplete names a source that gave no answer for that month (beecomm / books / archive) — the total is then without that part: say so.',
  };
}
