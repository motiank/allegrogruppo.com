// The VAT report (דוח מע"מ; owner, 2026-12-26: "the VAT report = the VAT output minus the VAT input") — pure, composed from the two
// reports already built: the income for VAT (lib/vatIncome.js → VAT output = 18/118 of the income, every part with VAT) and the input
// VAT (lib/vatInput.js → the input VAT the accountant posted, the real number; 18/118 of the expenses as a reference). Per company
// and month, with a total per month, and the two warnings carried over (archive invoices not in the books, documents entered twice).
import { r2, VAT_RATE_PCT } from './vatRules.js';

const monthRow = (list, ym) => (list || []).find((m) => m.month === ym) || null;

/** The net line of one month from the income month row and the input month row (either may be missing). */
export function netLine(inc, inp) {
  const income = inc?.income ?? null;
  const rep = inp?.report ?? null;
  const outputVat = income ? income.vat : null;
  const inputVat = rep ? rep.inputVatPosted : null;
  const inputVatIfAll18 = rep ? rep.vatIfAll18 : null;
  return {
    incomeWithVat: income ? income.total : null,
    outputVat,
    expensesWithVat: rep ? rep.expensesWithVat : null,
    inputVatPosted: inputVat,
    inputVatIfAll18,
    toPay: outputVat != null && inputVat != null ? r2(outputVat - inputVat) : null,
    toPayIfAll18: outputVat != null && inputVatIfAll18 != null ? r2(outputVat - inputVatIfAll18) : null,
    alerts: {
      archiveNotInBooks: inp?.archive?.available ? { count: inp.archive.notInBooks.count, total: inp.archive.notInBooks.total } : null,
      duplicates: inp?.duplicates?.available ? { documents: inp.duplicates.documents, extraAmount: inp.duplicates.extraAmount, vatIfAll18OfExtra: inp.duplicates.vatIfAll18OfExtra } : null,
    },
    incomplete: [...(inc?.incomplete || []).map((x) => `income:${x}`), ...(inp?.incomplete || []).map((x) => `input:${x}`)],
  };
}

/**
 * @param {object} income  the result of vatReport (lib/vatIncome.js buildVatReport)
 * @param {object} input   the result of vatInput (lib/vatInput.js buildVatInput)
 */
export function buildVatStatement(income, input) {
  const months = (income?.total || input?.total || []).map((m) => m.month);
  const keys = new Map();
  for (const c of income?.companies || []) keys.set(c.companyKey, c.company);
  for (const c of input?.companies || []) if (!keys.has(c.companyKey)) keys.set(c.companyKey, c.company);
  const companies = [...keys].map(([key, label]) => {
    const inc = (income?.companies || []).find((c) => c.companyKey === key);
    const inp = (input?.companies || []).find((c) => c.companyKey === key);
    return { company: label, companyKey: key, months: months.map((ym) => ({ month: ym, ...netLine(monthRow(inc?.months, ym), monthRow(inp?.months, ym)) })) };
  });
  const total = months.map((ym) => {
    const i = monthRow(income?.total, ym);
    const x = monthRow(input?.total, ym);
    const outputVat = i ? i.income.vat : null;
    const inputVat = x ? x.report.inputVatPosted : null;
    return {
      month: ym,
      incomeWithVat: i ? i.income.total : null,
      outputVat,
      expensesWithVat: x ? x.report.expensesWithVat : null,
      inputVatPosted: inputVat,
      inputVatIfAll18: x ? x.report.vatIfAll18 : null,
      toPay: outputVat != null && inputVat != null ? r2(outputVat - inputVat) : null,
      toPayIfAll18: outputVat != null && x ? r2(outputVat - x.report.vatIfAll18) : null,
    };
  });
  return {
    report: 'vat_statement',
    period: income?.period || input?.period || null,
    detail: Boolean(income?.detail || input?.detail),
    vatRatePct: VAT_RATE_PCT,
    rule: `VAT report (דוח מע"מ) = the VAT output − the VAT input: outputVat = ${VAT_RATE_PCT}/${100 + VAT_RATE_PCT} of the income for VAT (the income report: cards + 80% of חבר + cash + Wolt + customers, with VAT); inputVatPosted = the input VAT the accountant posted in the books that month (the real number); toPay = outputVat − inputVatPosted. inputVatIfAll18 / toPayIfAll18 = with 18/118 of all the expenses instead — a reference only (owner, 2026-12-26)`,
    net: { companies, total },
    alert: Boolean(input?.alert),
    duplicatesAlert: Boolean(input?.duplicatesAlert),
    income,
    input,
    note:
      'net.companies[].months[] / net.total[] = the VAT report lines: incomeWithVat, outputVat, expensesWithVat, inputVatPosted, toPay (and the 18/118 references). ' +
      'income = the full income-for-VAT report (its own note applies), input = the full input VAT report (its note applies: open with the archive alert when input.alert is true, then the duplicates when duplicatesAlert is true). ' +
      'incomplete on a month names a source that gave nothing (income:… / input:…): the line is then without that part — say so.',
  };
}
