// The התאמת כרטסות page (owner 2026-12-02: "a dedicated interface like the bank recon: once I upload a supplier or customer
// כרטסת and ask for a reconciliation, the answer opens the page or links to it; a filter tool and sections: 1. on our side
// and missing on the other side, 2. the opposite, 3. common"). Pure: the result of shared/statementCompare.js (one company
// of a statement_compare calc) as four flat row lists, the filters and the totals. Shared by the server
// (src/services/statementRecon.js), the page (client/pages/StatementRecon.js) and the tests; no DOM, no DB.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (s) => String(s ?? '').trim();
/** The sections in the page's order: ours-only, theirs-only, the same document with another amount, common. */
export const SECTIONS = ['onlyOurs', 'onlyTheirs', 'amountDiffers', 'matched'];
/** How a pair was matched (shared/statementCompare.js `how`) → a short key for the page's words. */
export const howKey = (how) => (/number/.test(how || '') ? 'number' : /one-off/.test(how || '') ? 'oneOff' : /date/.test(how || '') ? 'date' : 'other');

/** The matched pairs of a compare result, wherever the calc put them (the stored copy keeps them in pageOnly). */
export const matchedOf = (cmp) => (Array.isArray(cmp?.matched) ? cmp.matched : Array.isArray(cmp?.pageOnly?.matched) ? cmp.pageOnly.matched : []);

/**
 * The four row lists of one company's compare result. Every row is flat: { id, section, date, reference, description, kind,
 * amount } — a pair (amountDiffers, matched) carries both sides: date / reference / description are THEIRS, oursDate /
 * oursReference / oursDescription OURS; amountDiffers has theirsAmount, oursAmount, difference (theirs − ours); matched has how.
 */
export function sectionRows(cmp) {
  const one = (section, x, i) => ({ id: `${section}-${i}`, section, date: x.date || null, reference: norm(x.reference) || '', description: norm(x.description) || '', kind: x.kind, amount: r2(x.amount), ...(x.type ? { type: x.type } : {}), ...(x.archiveCheque ? { archiveCheque: x.archiveCheque } : {}) });
  const pair = (section, p, i) => ({
    id: `${section}-${i}`, section, date: p.theirs?.date || null, reference: norm(p.theirs?.reference) || '', description: norm(p.theirs?.description) || '', kind: p.theirs?.kind || p.ours?.kind,
    oursDate: p.ours?.date || null, oursReference: norm(p.ours?.reference) || '', oursDescription: norm(p.ours?.description) || '',
    amount: r2(p.theirs?.amount), theirsAmount: r2(p.theirs?.amount), oursAmount: r2(p.ours?.amount),
    ...(section === 'amountDiffers' ? { difference: r2(p.difference ?? (p.theirs?.amount || 0) - (p.ours?.amount || 0)) } : { how: howKey(p.how) }),
  });
  return {
    onlyOurs: (cmp?.onlyOurs || []).map((x, i) => one('onlyOurs', x, i)),
    onlyTheirs: (cmp?.onlyTheirs || []).map((x, i) => one('onlyTheirs', x, i)),
    amountDiffers: (cmp?.amountDiffers || []).map((p, i) => pair('amountDiffers', p, i)),
    matched: matchedOf(cmp).map((p, i) => pair('matched', p, i)),
  };
}

/** The sums of a row list: { count, charges, payments, net (charges − payments), difference (amountDiffers: Σ theirs − ours) }. */
export function totalsOf(rows) {
  let charges = 0; let payments = 0; let difference = 0;
  for (const r of rows || []) {
    if (r.kind === 'charge') charges += Number(r.amount) || 0; else payments += Number(r.amount) || 0;
    difference += Number(r.difference) || 0;
  }
  return { count: (rows || []).length, charges: r2(charges), payments: r2(payments), net: r2(charges - payments), difference: r2(difference) };
}

/** The kinds of the rows with their counts, charges first: [{ kind, count }]. */
export function kindFacets(rows) {
  const by = new Map();
  for (const r of rows || []) by.set(r.kind, (by.get(r.kind) || 0) + 1);
  return ['charge', 'payment'].filter((k) => by.has(k)).map((kind) => ({ kind, count: by.get(kind) }));
}

/** The first and last date over the rows (both sides of a pair): { from, to } or nulls. */
export function periodOf(rows) {
  let from = null; let to = null;
  for (const r of rows || []) for (const d of [r.date, r.oursDate]) {
    if (!d) continue;
    if (!from || d < from) from = d;
    if (!to || d > to) to = d;
  }
  return { from, to };
}

const asSet = (v) => (v == null ? null : v instanceof Set ? (v.size ? v : null) : Array.isArray(v) ? (v.length ? new Set(v) : null) : null);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/**
 * The rows that pass the filters: q = words (every word) in the reference, the description (both sides), the amount's
 * digits or the cheque number of an archive hint; kinds = a set of allowed kinds (charge / payment; empty = all);
 * from / to = a day window — a row passes when one of its dates is inside.
 */
export function filterRows(rows, { q = null, kinds = null, from = null, to = null } = {}) {
  const words = norm(q).toLowerCase().split(/\s+/).filter(Boolean);
  const kindSet = asSet(kinds);
  const f = DAY.test(from || '') ? from : null;
  const t = DAY.test(to || '') ? to : null;
  return (rows || []).filter((r) => {
    if (kindSet && !kindSet.has(r.kind)) return false;
    if (f || t) {
      const days = [r.date, r.oursDate].filter(Boolean);
      if (days.length && !days.some((d) => (!f || d >= f) && (!t || d <= t))) return false;
    }
    if (words.length) {
      const hay = [r.reference, r.oursReference, r.description, r.oursDescription, r.amount, r.theirsAmount, r.oursAmount, r.difference, r.archiveCheque?.cheque, r.archiveCheque?.payee]
        .filter((v) => v != null && v !== '').map((v) => String(v).toLowerCase()).join(' ');
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** A short record of one company's compare result for a list of past reconciliations (no rows). */
export function summaryOf(co) {
  return {
    companyKey: co?.companyKey ?? null,
    company: co?.company ?? null,
    account: co?.account ?? null,
    party: co?.theirs?.party ?? co?.account?.name ?? null,
    perspective: co?.perspective === 'customer' ? 'customer' : 'supplier',
    period: co?.period ?? null,
    counts: co?.counts ?? null,
    balance: co?.balance ?? null,
  };
}
