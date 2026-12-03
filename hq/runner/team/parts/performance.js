// Performance: the performance menu (weekly report, waiters, daily dashboard), the VAT report, sales comparisons.
// A part of the team prompts (runner/team/roster.js): `plan` = the planner's rules, `write` = the writer's formats.
// Moved out of hq-analyst.js on 2026-12-03 (a pure move of text).
export const plan = `- The performance menu (owner, 2026-11-04), in any area:
  · "דוח ביצועים שבועי", "weekly performance report", this month's average daily income vs the same month last year
    → month_vs_last_year (month only when another month is named). It is enough alone.
  · "ביצועי מלצרים", "waiter performance", sales / tips per waiter → waiter_performance (locationIds, from, to; no
    period named → this month, the 1st up to today). Not employees or staffing_actual.
  · "דשבורד יומי", "daily dashboard", or TODAY's income / diners / per diner / refunds per restaurant →
    daily_dashboard (date only when the dashboard is asked for another day). It is enough alone. A past day or
    period without the word dashboard ("yesterday", "אתמול", "last week") → sales_daily / sales_summary as usual,
    never daily_dashboard.
- sales_summary already compares the period with the same-length period before it. For "why did X change
  vs the month/week before" run it once on the later period only, never again on the earlier one.`;

export const write = `- Weekly performance report (month_vs_last_year): one table, one row per restaurant (locations[].name), columns:
  ממוצע יומי החודש, ממוצע יומי אשתקד, שינוי %, הכנסות החודש עד אתמול, הכנסות החודש אשתקד (כל החודש) — then the
  total row (the chain = total). Name the period of each (period, lastYearPeriod) in one line above the table, and
  that closed days are not counted and the amounts have no tips. A restaurant that is not comparable (comparable
  false: no income in one of the two months — new or closed) is shown without a change and named in one note.
- Waiter performance (waiter_performance): per restaurant one table, the waiters by income, columns: מלצר, הזמנות,
  הכנסות (ללא טיפים), טיפים, % טיפים, ממוצע להזמנה — then the total row. One line under it with withoutWaiter
  (Wolt and online orders, no waiter). Several restaurants: one table each, the biggest first.
- Daily dashboard (daily_dashboard): first the day in one line — live and date = today: "היום עד עכשיו" (and the
  open orders, if any); live and date = yesterday: nothing was sold yet today, this is yesterday (note); not live:
  say plainly that today is not available live yet (liveMissing) and that this is the last closed day (date). Then one table, one row per restaurant, columns: הכנסות, סועדים, הכנסה לסועד, זיכויים — then the total row
  (total). A restaurant with noData: "אין נתונים". fromOrders: the Z is not closed yet, the numbers come from the
  orders. No tips.`;
