// The GROUP of every calculation (2026-12-03, the AI team): a team member's planner gets only the calcs of its own
// groups (runner/team/roster.js), so the context stays small. Pure, shared by the server (services/ai.js catalogue adds
// `group` to every calc) and the runner. A calc with no row here is `general` (given to every member) — add new calcs here.
export const CALC_GROUPS = {
  // Beecomm: sales and the register
  sales_summary: 'performance',
  sales_daily: 'performance',
  sales_by_shift: 'performance',
  sales_by_dish: 'performance',
  sales_anomalies: 'performance',
  month_vs_last_year: 'performance',
  waiter_performance: 'performance',
  daily_dashboard: 'performance',
  // the card money and the VAT report (Beecomm payments, also the accounting area's register-vs-bank questions)
  payments_summary: 'cards',
  card_income_week: 'cards',
  cards_vs_bank: 'cards',
  vat_report: 'cards',
  // the uploaded bank file
  bank_summary: 'bank',
  bank_transactions: 'bank',
  // manpower
  labor_summary: 'manpower',
  planned_vs_actual_hours: 'manpower',
  shift_demand_recent: 'manpower',
  shift_profile: 'manpower',
  staffing_forecast_week: 'manpower',
  staffing_actual: 'manpower',
  clock_rows: 'manpower',
  attendance_report: 'manpower',
  staffing_plan_lines: 'manpower',
  staffing_forecast: 'manpower',
  staffing_rules: 'manpower',
  employees: 'manpower',
  staff_changes: 'manpower',
  employee_number: 'manpower',
  payroll_files: 'manpower',
  payroll_issues: 'manpower',
  // stock and purchasing
  order_list: 'stock',
  item_patterns: 'stock',
  shortages: 'stock',
  // the books (the Finance API)
  finance_status: 'finance',
  pnl: 'finance',
  cash_position: 'finance',
  branch_costs: 'finance',
  sales_vs_books: 'finance',
  spending: 'finance',
  aging: 'finance',
  intercompany: 'finance',
  trial_balance: 'finance',
  account_card: 'finance',
  journal_search: 'finance',
  bank_reconciliation: 'finance',
  bank_recon_report: 'finance',
  bank_open_items: 'finance',
  bank_match_suggestions: 'finance',
  customer_invoices: 'finance',
  supplier_invoices: 'finance',
  statement_compare: 'finance',
  account_statement: 'finance',
  cheques: 'finance',
  cheques_file: 'finance',
  priority_cheques: 'finance',
  cheque_archive: 'finance',
  vat_summary: 'finance',
  vat_input: 'finance',
  vat_statement: 'finance',
  invoice_duplicates: 'finance',
  withholding: 'finance',
  allocation_numbers: 'finance',
  latest_invoices: 'finance',
  drive_invoices: 'finance',
  invoice_tracking: 'finance',
  missing_invoices: 'finance',
  payroll_check: 'finance',
  exceptions: 'finance',
  change_history: 'finance',
  // the owner's planned bank transfers
  payments_due: 'payments',
  // the court cases
  legal_cases: 'legal',
  legal_case: 'legal',
  legal_hearings: 'legal',
  legal_tasks: 'legal',
  legal_documents: 'legal',
  legal_document: 'legal',
  // for everyone
  data_quality: 'general',
  team_rules: 'general',
  pending_decisions: 'general',
};

export const GROUPS = ['performance', 'cards', 'bank', 'manpower', 'stock', 'finance', 'payments', 'legal', 'general'];

export const groupOf = (name) => CALC_GROUPS[name] || 'general';

/** The calcs of a list that a member with these groups may plan (null groups = all of them). `general` is always in. */
export function calcsOfGroups(calculations, groups) {
  if (!groups) return calculations;
  const set = new Set([...groups, 'general']);
  return (calculations || []).filter((c) => set.has(c.group || groupOf(c.name)));
}
