// The התאמת כרטסות page's data (owner 2026-12-02: a dedicated page like the bank reconciliation report for a supplier's or
// customer's statement against our books). Nothing new is computed here: a statement_compare answer in the chat already
// holds the whole comparison in its calcs_json (shared/statementCompare.js, incl. the matched pairs the model never sees),
// and the page reads it by the question's id. Chain admin only (the route); any admin may open any such question — the
// data is the books, which every chain admin sees anyway.
import { q, one, err, parseJson } from '../db.js';
import { sectionRows, summaryOf } from '../../lib/statementRecon.js';

const compareOf = (r) => (parseJson(r?.calcs_json) || []).find((x) => x?.calc === 'statement_compare' && x.result && !x.error) || null;
const companiesOf = (c) => (c?.result?.companies || []).filter((x) => x && x.available !== false && !x.ambiguous && x.counts);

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
