// The income for VAT — the rules (owner, 2026-12-26: "refactor the income calculation for VAT"), pure, on the rows of the
// Beecomm payments report (source.payments: { type, typeName, brand, inZ, charges, refunded }) and on the invoice rows of the
// books and of the Drive archive. services/vatIncome.js fetches, lib/vatIncome.js adds up with these rules.
//
//   From Beecomm (the Z, paid − refunded = Beecomm's "סה״כ", no tips):
//     creditCards = the card brands of the credit type (אשראי): VISA, MASTERCARD, AMEX (and DINERS, ISRACARD, DISCOVER, MAESTRO —
//                   "credit card" as the owner defined it on 2026-10-26 / 2026-11-03), each brand apart.
//     hever       = the brands "PRIVATE LABEL BRAND - חבר" and "PRIVATE LABEL BRAND" (both are חבר, owner 2026-11-09); only
//                   HEVER_COUNT_PCT (80%) of it is income for VAT — the other 20% is Hever's commission, which Hever does not invoice.
//     cash        = the payment type מזומן (type 2).
//     Everything else Beecomm has (Wolt, הקפה, מולטיפס, תן ביס, Sodexo, cheques, Mishloha…) is IGNORED here: it is invoiced —
//     by us (Wolt, תן ביס, הקפה) or by the voucher company — so its VAT comes through the invoices below. It is listed
//     (ignored[]) so nothing is hidden; the Wolt and תן ביס amounts are kept next to their lines for the comparison.
//   Wolt and תן ביס (the two delivery channels; owner, 2026-12-26 evening: "first pick all the income invoices for those customers,
//     then check the archive for invoices missing from the books and add those; in 10bis only: no income invoice and no archive
//     invoice → just use the Beecomm numbers"): the line = the channel's invoices in the books (its customer accounts and its
//     income accounts, named Wolt / תן ביס) + the archive invoices of the channel that have no match in the books (lib/vatIncome.js
//     matches them the tracking page's way: the allocation number, else the number + the date + the sum). Only תן ביס falls back
//     to the Beecomm payments when both are empty; Wolt with nothing is 0 and said.
//   From the books (Hashavshevet): every other customer invoice and credit note of the month (customers, grouped by the customer),
//     except the register postings (kind register — the monthly Z postings, already counted through Beecomm), reported apart.
//   total = creditCards + hever × 80% + cash + wolt + tenbis + customers — every number WITH VAT; vat = total × 18/118 is given
//   too ("later we will deduct the VAT"), beforeVat = total − vat.
export const VAT_RATE_PCT = 18;
export const HEVER_COUNT_PCT = 80;
export const VAT_DEDUCT_PCT = 100 - HEVER_COUNT_PCT; // Hever's commission
export const CREDIT_TYPE = 1;
export const CASH_TYPE = 2;
export const HEVER_BRAND = 'PRIVATE LABEL BRAND';
// "credit card" in Beecomm (owner 2026-10-26, 2026-11-03); a few spellings people and Beecomm use
export const CREDIT_CARD_BRANDS = ['VISA', 'MASTERCARD', 'AMEX', 'DINERS', 'ISRACARD', 'DISCOVER', 'MAESTRO'];
const BRAND_ALIAS = { AMX: 'AMEX', 'AMERICAN EXPRESS': 'AMEX', MASTER: 'MASTERCARD', 'MASTER CARD': 'MASTERCARD' };

export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const brandKey = (b) => {
  const k = String(b || '').trim().toUpperCase();
  return BRAND_ALIAS[k] || k;
};
/** A row of חבר: a credit-type brand row whose brand starts with "PRIVATE LABEL BRAND" (with or without "- חבר"). */
export const isHever = (r) => Number(r.type) === CREDIT_TYPE && String(r.brand || '').trim().toUpperCase().startsWith(HEVER_BRAND);
/** A credit-card brand row (VISA, MASTERCARD, AMEX…). */
export const isCreditCard = (r) => Number(r.type) === CREDIT_TYPE && r.brand != null && CREDIT_CARD_BRANDS.includes(brandKey(r.brand));
/** The cash total row (type 2 מזומן; the name is checked too, in case the code differs in a branch). */
export const isCash = (r) => r.brand == null && (Number(r.type) === CASH_TYPE || /^(מזומן|cash)$/i.test(String(r.typeName || '').trim()));
/** Wolt, in any spelling the books and the archive use ("וולט", "מולט" is a typo of the bookkeeper, "Wolt Enterprises"). */
export const isWoltName = (s) => /wolt|וולט|הכנסות מולט/i.test(String(s || ''));
/** תן ביס (10bis), in any spelling the books, the archive and Beecomm use ("תן ביס", "תנביס משלוחים" — a Beecomm type of 2025, "10bis"). */
export const isTenbisName = (s) => /תנ[\s-]?ביס|תן[\s-]?ביס|10 ?bis|ten ?bis/i.test(String(s || ''));

export const blankSums = () => ({ creditCards: 0, brands: {}, hever: 0, cash: 0, ignored: {} });

/**
 * Adds one payments-report row (in the Z) to the month's sums. Rows outside the Z are skipped by the caller.
 * The credit type's total row is skipped (its brand rows are added one by one); every other type is added by its total row
 * only (its brand rows, e.g. WOLT inside וולט, are inside that total).
 */
export function addRow(m, r) {
  const net = Number(r.charges || 0) - Number(r.refunded || 0);
  if (Number(r.type) === CREDIT_TYPE) {
    if (r.brand == null) return m; // the type's total: the brands below are inside it
    if (isHever(r)) m.hever += net;
    else if (isCreditCard(r)) {
      const b = brandKey(r.brand);
      m.creditCards += net;
      m.brands[b] = (m.brands[b] || 0) + net;
    } else {
      const k = String(r.brand).trim(); // Mishloha and any new brand: not a card, not חבר — ignored, listed
      m.ignored[k] = (m.ignored[k] || 0) + net;
    }
    return m;
  }
  if (r.brand != null) return m; // a brand row of another type: inside its type's total
  if (isCash(r)) m.cash += net;
  else {
    const k = String(r.typeName || r.type).trim();
    m.ignored[k] = (m.ignored[k] || 0) + net;
  }
  return m;
}

/** The Beecomm part of one month from its sums: the cards (with the brands), חבר full and counted, the cash, the ignored types. */
export function beecommLine(m) {
  const heverCounted = (m.hever * HEVER_COUNT_PCT) / 100;
  return {
    creditCards: r2(m.creditCards),
    brands: Object.entries(m.brands)
      .sort(([, a], [, b]) => b - a)
      .map(([brand, amount]) => ({ brand, amount: r2(amount) })),
    hever: r2(m.hever),
    heverCountPct: HEVER_COUNT_PCT,
    heverDeduction: r2(m.hever - heverCounted),
    heverCounted: r2(heverCounted),
    cash: r2(m.cash),
    beecommIncome: r2(m.creditCards + heverCounted + m.cash),
    ignored: Object.entries(m.ignored)
      .filter(([, v]) => Math.abs(v) >= 0.005)
      .sort(([, a], [, b]) => b - a)
      .map(([name, amount]) => ({ name, amount: r2(amount) })),
  };
}

/** The income for VAT of one month from its six parts (all with VAT), the VAT inside it and the amount before VAT. */
export function incomeLine({ creditCards = 0, heverCounted = 0, cash = 0, wolt = 0, tenbis = 0, customers = 0 }) {
  const total = creditCards + heverCounted + cash + wolt + tenbis + customers;
  const vat = (total * VAT_RATE_PCT) / (100 + VAT_RATE_PCT);
  return { creditCards: r2(creditCards), hever: r2(heverCounted), cash: r2(cash), wolt: r2(wolt), tenbis: r2(tenbis), customers: r2(customers), total: r2(total), vatRatePct: VAT_RATE_PCT, vat: r2(vat), beforeVat: r2(total - vat) };
}

/**
 * Where a customer-invoice row of the books goes: wolt (the Wolt customer and income accounts — named Wolt in the account name or
 * in the entry's description, e.g. "הכנסות וולט 11.2026 ראש פינה" on the account "הכנסות ג'ויה ראש פינה"; the bookkeeper keeps the
 * income accounts in the register group), tenbis (the תן ביס customer, the same way), register (the monthly Z postings, kind
 * register) or customer.
 */
export const bookGroup = (row) =>
  isWoltName(row.customerName) || isWoltName(row.description) ? 'wolt' : isTenbisName(row.customerName) || isTenbisName(row.description) ? 'tenbis' : row.kind === 'register' ? 'register' : 'customer';

/**
 * The customer invoices of the books grouped by the customer, biggest total first; a credit note is minus (the API gives it
 * so). withInvoices false = the totals only (the regular answer); true = every invoice under its customer (the detailed one).
 */
export function groupByCustomer(rows, { withInvoices = true } = {}) {
  const map = new Map();
  for (const r of rows) {
    const k = r.accountKey ?? r.customerName ?? '?';
    if (!map.has(k)) map.set(k, { customer: r.customerName ?? String(k), accountKey: r.accountKey ?? null, count: 0, total: 0, invoices: [] });
    const g = map.get(k);
    g.count++;
    g.total += Number(r.amount) || 0;
    if (withInvoices) g.invoices.push({ date: r.date, docNumber: r.docNumber ?? null, type: r.type, amount: r2(r.amount), ...(r.description ? { description: r.description } : {}), ...(r.allocationNumber ? { allocationNumber: r.allocationNumber } : {}), ...(r.posted === false ? { posted: false } : {}) });
  }
  return [...map.values()]
    .map((g) => {
      const out = { customer: g.customer, accountKey: g.accountKey, count: g.count, total: r2(g.total) };
      if (withInvoices) out.invoices = g.invoices.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      return out;
    })
    .sort((a, b) => b.total - a.total);
}

export const VAT_RULE =
  `income for VAT (every number WITH VAT) = Beecomm credit cards (VISA, MASTERCARD, AMEX, DINERS, ISRACARD, DISCOVER, MAESTRO of the type אשראי, paid − refunded, no tips) + ${HEVER_COUNT_PCT}% of the חבר payments (both PRIVATE LABEL BRAND brands; the other ${VAT_DEDUCT_PCT}% is Hever's commission, not invoiced) + the cash payments (מזומן) + Wolt + תן ביס + every other customer invoice and credit note of the month in the books (Hashavshevet), grouped by the customer. ` +
  `Wolt and תן ביס (owner, 2026-12-26): first every income invoice of the channel in the books (its customer and income accounts), then the archive invoices (Drive) of the channel that are missing from the books (no match by the allocation number, or by the number + date + sum) are added; תן ביס only: no invoice in the books and none in the archive → the Beecomm תן ביס payments stand in; Wolt with nothing is 0 and said. ` +
  `Every other Beecomm payment type (Wolt, הקפה, מולטיפס, תן ביס, Sodexo, cheques, Mishloha…) is ignored — it is invoiced, so its VAT comes through the invoices (listed under ignored so nothing is hidden; the Wolt and תן ביס amounts are shown next to their lines for the comparison). The register postings of the books (kind register, the monthly Z) are reported apart and NOT added (they would count the same money twice). ` +
  `vat = total × ${VAT_RATE_PCT}/${100 + VAT_RATE_PCT}; beforeVat = total − vat (owner, 2026-12-26)`;
