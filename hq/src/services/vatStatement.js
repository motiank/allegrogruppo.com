// The VAT report (דוח מע"מ; owner, 2026-12-26: "the VAT report, which contains the VAT output minus the VAT input"): the income-for-VAT
// report and the input VAT report run together, composed by lib/vatStatement.js. Chain admin only (the input side is the books).
import { vatReport } from './vatIncome.js';
import { vatInput } from './vatInput.js';
import { buildVatStatement } from '../lib/vatStatement.js';

/** @param scope { locationIds, info, companies, from, to }  @param p { detail?, invoices? } */
export async function vatStatement({ locationIds, info, companies, from, to }, { detail = false, invoices = false } = {}) {
  const [income, input] = await Promise.all([
    vatReport({ locationIds, from, to, info, companies, detail, invoices }),
    vatInput(companies, { from, to, detail, invoices }),
  ]);
  return buildVatStatement(income, input);
}
