// Supplier invoice tracking (מעקב חשבוניות ספקים, owner 2026-12-03): the supplier invoices the invoice agent filed in Drive
// against the supplier invoices in the books, side by side — number, allocation number (מס' הקצאה), date and sum on each
// side. The books' number is אסמכתא 2 (reference2; a supplier invoice keeps the supplier's invoice number there), else
// אסמכתא 1. The match, in the owner's order:
//   1. the allocation number — the same on both sides;
//   2. else the number (at least the 3 last digits equal) AND the date AND the sum.
// Everything else stays unmatched: Drive invoices with no entry, book entries with no Drive file. Pure: no DB, no Drive;
// shared by the admin Finance API (/finance/invoices/tracking) and its tests.

export const digitsOf = (s) => String(s ?? '').replace(/\D/g, '');
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);

/** A usable allocation number: 6+ digits (the Tax Authority's numbers have 9; "0" and blanks are none). */
export const allocationKey = (s) => {
  const d = digitsOf(s).replace(/^0+/, '');
  return d.length >= 6 ? d : null;
};

/** The books' number of a supplier invoice: אסמכתא 2, else אסמכתא 1 (0 and blanks are none). */
export const bookNumber = (e) => {
  for (const v of [e.reference2, e.reference]) {
    const d = digitsOf(v).replace(/^0+/, '');
    if (d) return d;
  }
  return null;
};

/** At least the 3 last digits equal (both sides need 3+ digits). */
export const lastDigitsFit = (a, b) => {
  const x = digitsOf(a), y = digitsOf(b);
  return x.length >= 3 && y.length >= 3 && x.slice(-3) === y.slice(-3);
};
/** How many last digits the two numbers share (to rank the candidates). */
const sharedSuffix = (a, b) => {
  const x = digitsOf(a), y = digitsOf(b);
  let n = 0;
  while (n < x.length && n < y.length && x[x.length - 1 - n] === y[y.length - 1 - n]) n++;
  return n;
};

const driveRow = (inv) => ({
  number: inv.number ?? null,
  allocationNumber: inv.allocationNumber ?? inv.allocation_number ?? null,
  date: inv.date ?? null,
  total: r2(inv.total),
  currency: inv.currency || 'ILS',
  party: inv.party ?? inv.party_folder ?? null,
  partyTaxId: inv.partyTaxId ?? inv.party_tax_id ?? null,
  docType: inv.docType ?? inv.doc_type ?? null,
  driveFileId: inv.driveFileId ?? inv.drive_file_id ?? null,
  file: inv.file ?? null,
  fileUrl: inv.fileUrl ?? inv.file_url ?? null,
  ...(inv.sameNumber || inv.same_number ? { sameNumber: true } : {}),
});
const bookRow = (e) => ({
  number: bookNumber(e),
  reference: e.reference ?? null,
  reference2: e.reference2 || null,
  allocationNumber: e.allocationNumber || null,
  date: e.date ?? null,
  total: r2(e.amount),
  supplier: e.accountName ?? null,
  accountKey: e.accountKey ?? null,
  year: e.year,
  transId: e.transId,
  type: e.type ?? null,
  posted: e.posted !== false,
  description: e.description ?? null,
});

/**
 * @param {object[]} invoices  the Drive index rows of the supplier (expense) invoices of the period
 * @param {object[]} entries   the books' supplier-invoice entries (all years are fine: a match may cross the period)
 * @param {object} o           { from, to (the period, for the books-only list), tolerance = 0.05 }
 * @returns {{ matched: [{ drive, books, how }], driveOnly: drive[], booksOnly: books[], summary }}
 */
export function trackInvoices(invoices, entries, { from = null, to = null, tolerance = 0.05 } = {}) {
  const D = (invoices || []).map(driveRow);
  const B = (entries || []).map(bookRow);
  const usedB = new Set();
  const matchOf = new Map(); // drive index → { bi, how }
  const sameSum = (d, b) => Math.abs(d.total - b.total) <= tolerance + 1e-9;

  // 1. the allocation number
  const byAlloc = new Map();
  B.forEach((b, bi) => {
    const k = allocationKey(b.allocationNumber);
    if (!k) return;
    if (!byAlloc.has(k)) byAlloc.set(k, []);
    byAlloc.get(k).push(bi);
  });
  D.forEach((d, di) => {
    const k = allocationKey(d.allocationNumber);
    if (!k) return;
    const cands = (byAlloc.get(k) || []).filter((bi) => !usedB.has(bi));
    if (!cands.length) return;
    // several entries with the same allocation number: the one with the same sum, then the same date
    cands.sort((x, y) => Number(sameSum(d, B[y])) - Number(sameSum(d, B[x])) || Number(B[y].date === d.date) - Number(B[x].date === d.date));
    usedB.add(cands[0]);
    matchOf.set(di, { bi: cands[0], how: 'allocation' });
  });

  // 2. the number (3+ last digits), the date and the sum
  const byDate = new Map();
  B.forEach((b, bi) => {
    if (!b.date) return;
    if (!byDate.has(b.date)) byDate.set(b.date, []);
    byDate.get(b.date).push(bi);
  });
  D.forEach((d, di) => {
    if (matchOf.has(di) || !d.date) return;
    const cands = (byDate.get(d.date) || []).filter((bi) => !usedB.has(bi) && sameSum(d, B[bi]) && lastDigitsFit(d.number, B[bi].number));
    if (!cands.length) return;
    cands.sort((x, y) => sharedSuffix(d.number, B[y].number) - sharedSuffix(d.number, B[x].number));
    usedB.add(cands[0]);
    matchOf.set(di, { bi: cands[0], how: 'number' });
  });

  const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));
  const matched = [...matchOf.entries()].map(([di, { bi, how }]) => ({ drive: D[di], books: B[bi], how }));
  matched.sort((a, b) => byDateDesc(a.drive, b.drive));
  const driveOnly = D.filter((_, di) => !matchOf.has(di)).sort(byDateDesc);
  const inPeriod = (b) => (!from || (b.date && b.date >= from)) && (!to || (b.date && b.date <= to));
  const booksOnly = B.filter((b, bi) => !usedB.has(bi) && inPeriod(b)).sort(byDateDesc);
  const sum = (xs, pick) => r2(xs.reduce((s, x) => s + num(pick(x)), 0));
  const booksInPeriod = B.filter(inPeriod);
  const summary = {
    drive: { invoices: D.length, total: sum(D, (x) => x.total) },
    books: { entries: booksInPeriod.length, total: sum(booksInPeriod, (x) => x.total) },
    matched: { count: matched.length, total: sum(matched, (x) => x.drive.total), byHow: { allocation: matched.filter((m) => m.how === 'allocation').length, number: matched.filter((m) => m.how === 'number').length } },
    driveOnly: { count: driveOnly.length, total: sum(driveOnly, (x) => x.total) },
    booksOnly: { count: booksOnly.length, total: sum(booksOnly, (x) => x.total) },
    rule: 'allocation number; else the number (3+ last digits equal) and the date and the sum',
  };
  return { matched, driveOnly, booksOnly, summary };
}

/** A text filter over the rows of the three lists: a supplier name, an invoice number or an allocation number. */
export function filterTracking(r, q) {
  const needle = String(q ?? '').trim();
  if (!needle) return r;
  const n = needle.toLowerCase();
  const d = digitsOf(needle);
  const hit = (x) => [x.party, x.supplier, x.description].some((v) => String(v ?? '').toLowerCase().includes(n)) || (d.length >= 3 && [x.number, x.allocationNumber, x.reference2, x.reference].some((v) => digitsOf(v).includes(d)));
  const matched = r.matched.filter((m) => hit(m.drive) || hit(m.books));
  const driveOnly = r.driveOnly.filter(hit);
  const booksOnly = r.booksOnly.filter(hit);
  return { ...r, matched, driveOnly, booksOnly, filtered: { q: needle, matched: matched.length, driveOnly: driveOnly.length, booksOnly: booksOnly.length } };
}
