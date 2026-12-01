// The התאמת כרטסות page's data (owner 2026-12-02: a dedicated page like the bank reconciliation report for a supplier's or
// customer's statement against our books). Nothing new is computed here: a statement_compare answer in the chat already
// holds the whole comparison in its calcs_json (shared/statementCompare.js, incl. the matched pairs the model never sees),
// and the page reads it by the question's id. Chain admin only (the route); any admin may open any such question — the
// data is the books, which every chain admin sees anyway.
import { q, one, err, parseJson } from '../db.js';
import { sectionRows, summaryOf, attachArchive, attachBankPaid, verifyTransfers } from '../../lib/statementRecon.js';
import { finance, financeCompanies, bank as sourceBank } from './source.js';
import { todayLocal } from '../db.js';
import logger from '../../lib/log.js';

// The scanned cheques of the Drive archive next to the payment rows (owner 2026-12-02: "do the best to display the cheque
// image"): one call per company with every payment amount of the comparison (the admin filters by amount, ± 0.01), matched
// here by cheque number else by date (lib attachArchive). Read time, so comparisons made before today get them too; the
// archive down = no pictures, the page still works.
async function withArchive(co, days) {
  try {
    const amounts = new Set();
    for (const rows of Object.values(co.sections)) for (const r of rows) if (r.kind === 'payment' && r.amount > 0 && !r.archiveCheque) amounts.add(r.amount);
    if (!amounts.size || !co.companyKey) return 0;
    const fc = await financeCompanies();
    const code = fc.companies?.find((c) => c.allegroKey === co.companyKey)?.code;
    if (!code) return 0;
    const a = await finance('/cheques/archive', { company: code, amount: [...amounts].join(','), limit: 5000 });
    if (!a.available) return 0;
    return attachArchive(co.sections, a.data || [], { days: days || 45 });
  } catch (e) {
    logger.warn(`[joya] statement recon: the cheque archive was not read: ${e.message}`);
    return 0;
  }
}

const compareOf = (r) => (parseJson(r?.calcs_json) || []).find((x) => x?.calc === 'statement_compare' && x.result && !x.error) || null;
const companiesOf = (c) => (c?.result?.companies || []).filter((x) => x && x.available !== false && !x.ambiguous && x.counts);

// "נפרע" (owner 2026-12-02): the stored bank lines of the company from the statement's first day to today (a cheque is paid
// after its line), matched to the payment rows by number and amount (lib attachBankPaid); then every transfer claimed on
// either side is looked for by amount and date (lib verifyTransfers — owner: "verify that every wire claimed in the card
// file exists in the bank data"). No bank data = no marks, transfers null.
async function withBankPaid(co) {
  const none = { paid: 0, transfers: null, bankFrom: null, bankTo: null };
  try {
    const hasPayments = Object.values(co.sections).some((rows) => rows.some((r) => r.kind === 'payment'));
    if (!hasPayments || !co.companyKey) return none;
    const from = co.period?.from || Object.values(co.sections).flat().map((r) => r.date || r.oursDate).filter(Boolean).sort()[0];
    if (!from) return none;
    const to = todayLocal();
    const res = await sourceBank(co.companyKey, from, to, { group: 'none' });
    if (!res.available) return none;
    const bank = res.rows.map((r) => ({ date: r.date, reference: r.reference, action: r.action, details: r.details, moneyOut: r.debit }));
    const paid = attachBankPaid(co.sections, bank);
    const transfers = verifyTransfers(co.sections, bank);
    return { paid, transfers, bankFrom: from, bankTo: to };
  } catch (e) {
    logger.warn(`[joya] statement recon: the bank lines were not read: ${e.message}`);
    return none;
  }
}

/** One question's comparison: the request, the calc's params and, per company, the summary and the four sections. */
export async function statementReconOf(requestId) {
  const id = Number(requestId);
  if (!Number.isInteger(id) || id <= 0) throw err('BAD_REQUEST', 'request (the question id) is needed');
  const r = await one(`SELECT id, username, question, status, created_at, calcs_json FROM joya_ai_requests WHERE id=:id`, { id });
  if (!r) throw err('NOT_FOUND', 'not found');
  const c = compareOf(r);
  if (!c) throw err('NOT_FOUND', 'this question has no statement comparison');
  const companies = companiesOf(c).map((co) => ({
    ...summaryOf(co),
    debt: co.debt ?? null,
    theirs: co.theirs ?? null,
    ours: co.ours ?? null,
    totals: co.totals ?? null,
    matchedHow: co.matchedHow ?? null,
    archiveHints: co.archiveHints ?? 0,
    warnings: co.warnings ?? [],
    sections: sectionRows(co),
  }));
  const days = Number(c.result?.params?.days ?? c.params?.days) || 45;
  for (const co of companies) {
    co.archivePictures = await withArchive(co, days);
    const b = await withBankPaid(co);
    co.paidCheques = b.paid;
    co.transfers = b.transfers;
    co.bankWindow = b.bankFrom ? { from: b.bankFrom, to: b.bankTo } : null;
  }
  const notes = (c.result?.companies || []).filter((x) => x && (x.available === false || x.ambiguous)).map((x) => ({ company: x.company, note: x.ambiguous ? 'several accounts match the party name' : x.note || 'not available' }));
  return {
    request: { id: r.id, username: r.username, question: r.question, status: r.status, createdAt: r.created_at },
    params: { q: c.params?.q ?? null, account: c.params?.account ?? null, from: c.params?.from ?? null, to: c.params?.to ?? null, perspective: c.params?.theirs?.perspective ?? null, days: c.result?.params?.days ?? c.params?.days ?? null },
    companies,
    notes,
  };
}

/** The last statement comparisons asked in the chat (newest first), one line each, for the page's list. */
export async function listStatementRecons({ limit = 30 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const rows = await q(
    `SELECT id, username, question, status, created_at, calcs_json FROM joya_ai_requests
      WHERE status='ANSWERED' AND calcs_json IS NOT NULL AND JSON_SEARCH(calcs_json, 'one', 'statement_compare', NULL, '$[*].calc') IS NOT NULL
      ORDER BY id DESC LIMIT ${n}`,
  );
  const out = [];
  for (const r of rows) {
    const c = compareOf(r);
    const cos = companiesOf(c);
    if (!cos.length) continue;
    out.push({ id: r.id, username: r.username, question: r.question, createdAt: r.created_at, companies: cos.map(summaryOf) });
  }
  return { recons: out };
}
