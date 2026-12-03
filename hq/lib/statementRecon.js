// The התאמת כרטסות page (owner 2026-12-02: "a dedicated interface like the bank recon: once I upload a supplier or customer
// כרטסת and ask for a reconciliation, the answer opens the page or links to it; a filter tool and sections: 1. on our side
// and missing on the other side, 2. the opposite, 3. common"). Pure: the result of shared/statementCompare.js (one company
// of a statement_compare calc) as four flat row lists, the filters and the totals. Shared by the server
// (src/services/statementRecon.js), the page (client/pages/StatementRecon.js) and the tests; no DOM, no DB.

import { digits } from '../../shared/statementCompare.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (s) => String(s ?? '').trim();
/** The sections in the page's order: ours-only, theirs-only, the same document with another amount, common. */
export const SECTIONS = ['onlyOurs', 'onlyTheirs', 'amountDiffers', 'matched'];
/** How a pair was matched (shared/statementCompare.js `how`) → a short key for the page's words. */
export const howKey = (how) => (/number/.test(how || '') ? 'number' : /one-off/.test(how || '') ? 'oneOff' : /date/.test(how || '') ? 'date' : 'other');

/** The matched pairs of a compare result, wherever the calc put them (the stored copy keeps them in pageOnly). */
export const matchedOf = (cmp) => (Array.isArray(cmp?.matched) ? cmp.matched : Array.isArray(cmp?.pageOnly?.matched) ? cmp.pageOnly.matched : []);

/**
 * OUR cheque lines read "שיק <number>" (owner 2026-12-02: "on our books I see שיק, 0 or the cheque number, and sometimes only 0 —
 * make sure it is שיק and the number"): a PAYMENT line of the books whose reference is a cheque number (1–7 digits, not 0) and
 * whose words are empty, "0", or a cheque word (שיק / שיק. / ש'ק / צ'ק / "שיק 1234"); a transfer (8+ digits) is never one. Returns
 * the number (digits, no leading zeros), else null. The words are theirs on the other side — never touched.
 */
export function chequeNumberOf(reference, description, kind) {
  if (kind && kind !== 'payment') return null;
  const n = digits(reference);
  if (!n || n.length > 7 || !/^\d+$/.test(norm(reference))) return null;
  const d = norm(description);
  return d === '' || d === '0' || /^(שיק|ש'ק|צ'ק|שק|צק)\.?(\s*\d+)?$/.test(d) ? n : null;
}
export const chequeText = (n) => `שיק ${n}`;
/** The reference shown for a line: אסמכתא 1, else אסמכתא 2 (our supplier invoices carry the invoice number there; owner 2026-12-03). */
const refOf = (x) => { const a = norm(x.reference); return a && a !== '0' ? a : norm(x.reference2) || a; };

/**
 * The four row lists of one company's compare result. Every row is flat: { id, section, date, reference, description, kind,
 * amount } — a pair (amountDiffers, matched) carries both sides: date / reference / description are THEIRS, oursDate /
 * oursReference / oursDescription OURS; amountDiffers has theirsAmount, oursAmount, difference (theirs − ours); matched has how.
 */
export function sectionRows(cmp) {
  // the ledger's trans_type "0" = no type set: nothing to show
  const typeOf = (x) => (x.type && String(x.type).trim() !== '0' ? { type: String(x.type).trim() } : {});
  const one = (section, x, i) => {
    const r = { id: `${section}-${i}`, section, date: x.date || null, reference: refOf(x), description: norm(x.description) || '', kind: x.kind, amount: r2(x.amount), ...typeOf(x), ...(x.archiveCheque ? { archiveCheque: x.archiveCheque } : {}) };
    if (section === 'onlyOurs') {
      const n = chequeNumberOf(x.reference, r.description, r.kind);
      if (n) { r.description = chequeText(n); r.oursCheque = n; }
    }
    return r;
  };
  const pair = (section, p, i) => {
    const n = chequeNumberOf(p.ours?.reference, p.ours?.description, p.ours?.kind);
    return {
    id: `${section}-${i}`, section, date: p.theirs?.date || null, reference: norm(p.theirs?.reference) || '', description: norm(p.theirs?.description) || '', kind: p.theirs?.kind || p.ours?.kind,
    oursDate: p.ours?.date || null, oursReference: p.ours ? refOf(p.ours) : '', oursDescription: n ? chequeText(n) : norm(p.ours?.description) || '', ...(n ? { oursCheque: n } : {}),
    amount: r2(p.theirs?.amount), theirsAmount: r2(p.theirs?.amount), oursAmount: r2(p.ours?.amount),
    ...(section === 'amountDiffers' ? { difference: r2(p.difference ?? (p.theirs?.amount || 0) - (p.ours?.amount || 0)) } : { how: howKey(p.how) }),
    };
  };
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

/** The DETAILS of a row (the details column's filter, owner 2026-12-02): their description, else ours, else "—"; every "שיק <number>" line is one entry, "שיק". */
export const detailKey = (r) => (norm(r?.description) || norm(r?.oursDescription) || '—').replace(/^שיק \d+$/, 'שיק');

/** The details of the rows, most frequent first: [{ name, count }] (the empty one last among equals). */
export function detailFacets(rows) {
  const by = new Map();
  for (const r of rows || []) by.set(detailKey(r), (by.get(detailKey(r)) || 0) + 1);
  return [...by.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name === '—') - (b.name === '—') || a.name.localeCompare(b.name, 'he'));
}

/** A row's reference against a cheque number: the same digits, or one ends with the other when both have 3+ digits (the amount must fit too, so a short suffix is safe; Hashavshevet keeps the last digits of a number). */
const numberFits = (a, b) => { const x = digits(a), y = digits(b); return !!x && !!y && (x === y || (x.length >= 3 && y.length >= 3 && (x.endsWith(y) || y.endsWith(x)))); };
const dayMs = 86400000;
const gapDays = (a, b) => (a && b ? Math.abs((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / dayMs) : Infinity);
/**
 * The scanned cheques of the Drive archive (Finance API /cheques/archive rows: cheque, date = the bank day, amount, payee,
 * payeeGuess, inBooks, imageId, image) put next to the PAYMENT rows of every section (owner 2026-12-02: "do the best to display
 * the cheque image"): the same amount (± tolerance) and the row's reference fits the cheque number, else the same amount
 * within `days` of one of the row's dates (the nearest). A row that already carries archiveCheque keeps it. Returns how many
 * rows got one. The hint = { cheque, bankDate, date, amount, payee, unsure?, inBooks, imageId, image, byNumber }.
 */
export function attachArchive(sections, archive, { days = 45, tolerance = 0.05 } = {}) {
  const list = (Array.isArray(archive) ? archive : []).filter((c) => c && Number.isFinite(Number(c.amount)));
  if (!list.length) return 0;
  let n = 0;
  for (const rows of Object.values(sections || {})) for (const r of rows || []) {
    if (r.kind !== 'payment' || r.archiveCheque) continue;
    const amount = Number(r.amount) || 0;
    const same = list.filter((c) => Math.abs(Math.abs(Number(c.amount)) - amount) <= tolerance + 1e-9);
    if (!same.length) continue;
    const refs = [r.reference, r.oursReference].filter(Boolean);
    const byNumber = same.filter((c) => refs.some((x) => numberFits(x, c.cheque)));
    const dates = [r.date, r.oursDate].filter(Boolean);
    const near = (c) => Math.min(...dates.map((d) => gapDays(d, c.date)), Infinity);
    let pick = null; let viaNumber = false;
    if (byNumber.length) { pick = byNumber.sort((a, b) => near(a) - near(b))[0]; viaNumber = true; }
    else { const close = same.filter((c) => near(c) <= days).sort((a, b) => near(a) - near(b)); pick = close[0] || null; }
    if (!pick) continue;
    r.archiveCheque = { cheque: pick.cheque, bankDate: pick.date, date: pick.date, amount: Math.abs(Number(pick.amount)), payee: pick.payee || pick.payeeGuess || null, ...(pick.payee ? {} : pick.payeeGuess ? { unsure: true } : {}), inBooks: pick.inBooks, imageId: pick.imageId || null, image: pick.image || null, byNumber: viaNumber };
    n++;
  }
  return n;
}

/**
 * "נפרע" next to a cheque (owner 2026-12-02: "a cheque that was paid and appears in our bank pages"): the stored bank lines
 * (the rows of the bank page: date, reference = the cheque number on a cheque line, moneyOut) against the PAYMENT rows of
 * every section — the same amount (± tolerance) and the row's reference (or its archive cheque's number) fits the bank
 * line's reference. A row with an archive cheque and no bank line is paid too (the archive holds only cheques the bank
 * paid). Sets row.paid = { date, reference, source: 'bank' | 'archive' }; returns how many rows got it.
 */
export function attachBankPaid(sections, bankRows, { tolerance = 0.05 } = {}) {
  const lines = (Array.isArray(bankRows) ? bankRows : []).filter((b) => b && Number(b.moneyOut ?? b.debit) > 0 && digits(b.reference));
  let n = 0;
  for (const rows of Object.values(sections || {})) for (const r of rows || []) {
    if (r.kind !== 'payment' || r.paid) continue;
    const amount = Number(r.amount) || 0;
    const numbers = [r.reference, r.oursReference, r.archiveCheque?.cheque].filter((x) => digits(x));
    let hit = null;
    if (numbers.length) {
      const cands = lines.filter((b) => Math.abs(Number(b.moneyOut ?? b.debit) - amount) <= tolerance + 1e-9 && numbers.some((x) => numberFits(x, b.reference)));
      const near = (b) => Math.min(...[r.date, r.oursDate].filter(Boolean).map((d) => gapDays(d, b.date)), Infinity);
      hit = cands.sort((a, b) => near(a) - near(b))[0] || null;
    }
    if (hit) r.paid = { date: hit.date, reference: String(hit.reference), source: 'bank' };
    else if (r.archiveCheque?.bankDate) r.paid = { date: r.archiveCheque.bankDate, reference: String(r.archiveCheque.cheque ?? ''), source: 'archive' };
    else continue;
    n++;
  }
  return n;
}

/** A payment row that is a bank transfer (a "wire"): its words say so, or its reference is a bank reference (8+ digits). */
export const isTransfer = (r) => /העבר|ה\.?ב\.?(?![א-ת])|זיכוי בנק|מס"?ב(?![א-ת])|transfer|wire|bank/i.test(`${r?.description || ''} ${r?.oursDescription || ''}`) || digits(r?.reference).length >= 8 || digits(r?.oursReference).length >= 8;
const isBankTransfer = (b) => /העבר|מס"?ב|זה"ב|transfer/i.test(String(b?.action || b?.details || ''));

/**
 * The transfers claimed in the statement or in our books against the bank data (owner 2026-12-02: "verify that every wire
 * claimed in the card file exists in the bank data"): every payment row that isTransfer must have a bank line with the
 * same amount (± tolerance) within `days` of one of its dates — a transfer line of the bank first, else any money-out
 * line; each bank line answers one claim. A row already marked paid (by number) counts as found. A claim with no bank
 * line gets row.bankMissing = true. Returns { total, found, missing }.
 */
export function verifyTransfers(sections, bankRows, { days = 10, tolerance = 0.05 } = {}) {
  const lines = (Array.isArray(bankRows) ? bankRows : []).map((b, i) => ({ ...b, i, out: Number(b.moneyOut ?? b.debit) || 0 })).filter((b) => b.out > 0);
  const used = new Set();
  const out = { total: 0, found: 0, missing: 0 };
  for (const rows of Object.values(sections || {})) for (const r of rows || []) {
    if (r.kind !== 'payment' || !isTransfer(r)) continue;
    out.total++;
    if (r.paid?.source === 'bank') { out.found++; continue; }
    const amount = Number(r.amount) || 0;
    const dates = [r.date, r.oursDate].filter(Boolean);
    const near = (b) => Math.min(...dates.map((d) => gapDays(d, b.date)), Infinity);
    const cands = lines.filter((b) => !used.has(b.i) && Math.abs(b.out - amount) <= tolerance + 1e-9 && near(b) <= days)
      .sort((a, b) => (isBankTransfer(b) - isBankTransfer(a)) || (near(a) - near(b)));
    const hit = cands[0] || null;
    if (hit) {
      used.add(hit.i);
      r.paid = { date: hit.date, reference: hit.reference == null ? '' : String(hit.reference), source: 'bank', by: 'amount+date' };
      out.found++;
    } else {
      r.bankMissing = true;
      out.missing++;
    }
  }
  return out;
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
 * details = a set of allowed details (detailKey; empty = all); from / to = a day window — a row passes when one of its dates is inside.
 */
export function filterRows(rows, { q = null, kinds = null, details = null, from = null, to = null } = {}) {
  const words = norm(q).toLowerCase().split(/\s+/).filter(Boolean);
  const kindSet = asSet(kinds);
  const detailSet = asSet(details);
  const f = DAY.test(from || '') ? from : null;
  const t = DAY.test(to || '') ? to : null;
  return (rows || []).filter((r) => {
    if (kindSet && !kindSet.has(r.kind)) return false;
    if (detailSet && !detailSet.has(detailKey(r))) return false;
    if (f || t) {
      const days = [r.date, r.oursDate].filter(Boolean);
      if (days.length && !days.some((d) => (!f || d >= f) && (!t || d <= t))) return false;
    }
    if (words.length) {
      const hay = [r.reference, r.oursReference, r.description, r.oursDescription, r.amount, r.theirsAmount, r.oursAmount, r.difference, r.archiveCheque?.cheque, r.archiveCheque?.payee, r.paid ? (isTransfer(r) ? 'מאומת' : 'נפרע') : '', r.bankMissing ? 'לא נמצא בבנק' : '']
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
