# Joya HQ

The AI headquarters of the **Allegro group restaurants** (built 2026-10-12 in the tradewit repo, moved here to the
Allegro repo on 2026-10-24). It analyses restaurant data, makes recommendations (ordering lists, weekly staffing),
lets managers edit and approve them, and learns from what they approved and what really happened. Address:
**https://hq.allegrogruppo.com** (planned; the admin is https://admin.allegrogruppo.com).

**A separate service in this repo**, like `admin/`, `order_sys/` and `events/`: own Express server (`server.js`,
port 4300), own phone app, own `package.json`, own systemd unit. It shares with the admin:
- **the users** — the Allegro admin users (`users.json` at the repo root, managed in the admin). The password is
  checked with the admin's own method (`admin/server/auth` `userApi.getUserKey`); Joya keeps its own session cookie.
- **the data** — read on demand from the admin **Local Data API** (`../local_api_readme.md`), never copied:
  `src/services/source.js` (client `lib/allegro.js`, answers kept in memory for 5 minutes). The API answers on
  its own machine only, which is why Joya runs on the same server as the admin.
- **the database server** — Joya's own records (decisions, edits, rules, notes, chat) are 10 tables
  `joya_*` (`sql/add-joya.sql`) in `DB_NAME` (the `allegro` DB; `JOYA_DB_NAME` overrides it). A real column only
  where we query on it; config lists and the lines/edits of a plan or list are JSON (see "Tables" below).

The AI runner is `runner/` (it talks to this service over HTTP).

## Run

```bash
cd hq
npm install
npm run build              # client/ → prod/ (the phone app)
npm start                  # :4300 (JOYA_HQ_PORT), host 127.0.0.1 (JOYA_HQ_HOST)
npm run runner             # the AI runner (answers the chat); needs Joya HQ running
npm run dev                # nodemon; with `npm run dev:client` (Vite :5175, proxies /api to :4300)
```

Env (`lib/env.js`, later files win): the repo-root `.env` (the DB of every Allegro service — **production**),
then `hq/.env` (Joya's secrets on the server), then `hq/.env.local` (development settings; no `DB_*`, so
development uses the production DB too). Example: `env.joya-hq.example`. Needs `JOYA_SESSION_SECRET` (the server refuses to
start without it) and, in production, `JOYA_API_KEY` (the runner's key) and `NODE_ENV=production` (secure cookie).
The chat needs the AI runner running, and all data needs the Allegro admin running (port 3021).

| Part | Where |
|---|---|
| Server | `server.js` — `/health`, `/api/session|login|logout`, `/api/joya/*`, the built app from `prod/` |
| Env, log, DB pool | `lib/env.js`, `lib/log.js` (pino), `lib/dbpool.js` |
| Logins, runner key | `src/auth/session.js`, `src/auth/machineKey.js`, `src/sessionRoutes.js` |
| API routes | `src/routes.js` |
| Permissions | `src/access.js` |
| Logic (pure, unit-tested) | `src/lib/` — `recommend.js`, `staffingRules.js`, `demand.js`, `fields.js`, `csv.js` |
| Source data (Allegro API) | `lib/allegro.js` (HTTP + 5-min memory cache), `src/services/source.js` (the only reader of source data) |
| Services (DB) | `src/services/` — replenishment, staffing, demand, analytics, payroll, quality, work (overview), master, ai |
| Phone app | `client/` — `index.js`, `App.js` (login or app), `Login.js`, `JoyaApp.js` (shell + routes), `pages/*`, `AskBox.js`, `i18n/` (provider `index.js` + dictionaries) |
| AI runner | `runner/` (`npm run runner`) — `claude -p` on the Claude subscription, no API key |
| Tests | `npm test` (logic) · end to end on the local mirror: `node scripts/fake-allegro.mjs 4399`, then `ALLEGRO_API_URL=http://localhost:4399/local-api/v1 JOYA_HQ_PORT=4360 node server.js`, then `node scripts/joya-smoke.mjs http://localhost:4360`, both with `ALLEGRO_USERS_FILE=<a test file>` (the smoke test writes its own users there) · `npm run test:runner` · planner eval (real model): `npm run eval`; its contexts: `node scripts/joya-eval-context.mjs` (local DB + fake API) |
| Demo | `scripts/fake-allegro.mjs` serves made-up source data of two demo branches (`demo-tlv`, `demo-hfa`) in the API's shapes; `node scripts/joya-seed-demo.mjs` (`--remove`) writes Joya's own demo records for them (menu, rules, past lists…), every row `is_demo = 1`. Both use `scripts/demo-defs.mjs`; dates are relative to the day they run |
| Logins and rights | only the Allegro admin users (`users.json`, added and changed in the admin); Settings → Users only shows them |

## What is kept apart

1. **Source data** — in Allegro, never copied here: Beecomm orders (`/beecomm/orders/stored`, a check = a closed
   order, amount = `netTotal − serviceAmount`), dish sales (`/beecomm/items/stored`), employees (`/employees`), Tabit
   clock rows (`/shifts/raw`), the saved payroll month (`/payroll`, `/shifts/summary`) and its daily payslip gross
   (`/labor/daily`). Entered here: the menu (`joya_menu_items`, by Beecomm dish id — from the API later, postponed)
   with its recipe (`recipe_json`), ingredients, shortages.
2. **Recommendations** — `joya_order_lists.recommendation_json`, `joya_staffing_plans.proposal_json`. Never edited.
3. **Manager edits** — `lines_json` (the working copy) and `edits_json` (who, when, before/after, `UI` or `CHAT`) on
   the list / plan row, `joya_attendance_corrections` (by Allegro raw shift id, with the raw times copied in; the raw
   row is never changed).
4. **Approved decisions** — `joya_order_lists.final_json`, `joya_staffing_plans.final_json`, frozen at approval.
5. **Execution / outcome** — `joya_order_lists.ordered_json` + `ordered_by/at` (marked as really ordered, separate
   from approved); actual demand and worked hours, computed from the source data ("planned vs actual").

Ids: a location id **is** the Allegro branch id (every `location_id` column is `VARCHAR(64)`). Joya keeps no locations
table: the list of branches, their names and companies come from `/branches` (the admin's `shared/restaurants.json`),
and a location is active when its branch had Beecomm orders in the last 60 days (`/status`); an inactive one (for
example a closed branch) is hidden from the picker. When Allegro cannot be reached, the last list read since the
server started is used. An employee id is Allegro's `employeeId`; an
attendance id is Allegro's raw shift id. The `roleAliases` config maps Allegro role names ('מלצר', 'פס חם'…) to Joya
role codes (Settings → Role names; unmapped names are listed on the data page). National ids and phones from Allegro are
never kept or shown.

`joya_audit_log` records every action with the user. `is_demo = 1` marks demonstration rows; the app shows a banner.

### Tables (2026-10-24: 27 → 10)

| Table | Holds |
|---|---|
| `joya_settings` | One JSON document per name: the numbers of the Settings page (`replenishment`, `staffing`, `labor`, `dataQuality`), `roles`, `roleAliases`, `staffingRules`, and per location `location:<id>` = its `shifts` and staffing `baseline`. Read whole, cached 30 s, written under a row lock (`db.js` `getConfig` / `updateConfig`). A shift's id is its code. |
| `joya_staffing_plans` | One row per location and week; `proposal_json`, `lines_json`, `edits_json`, `final_json`, `forecast_json`, `rules_json`. Line and edit ids are numbered inside the row. |
| `joya_order_lists` | One row per location and date; `recommendation_json`, `lines_json`, `edits_json`, `final_json`, `ordered_json`. |
| `joya_ingredients`, `joya_menu_items` (+ `recipe_json`), `joya_shortages` | Stock master data and reported shortages. |
| `joya_payroll_issues`, `joya_attendance_corrections` | Payroll checks (by period / status) and documented clock corrections (by raw shift id). |
| `joya_ai_requests` | The chat queue the runner polls by status. |
| `joya_payments` | The planned bank transfers of a company (the Payments area, 2026-11-07): payee, amount, a day or a week-of-month window, a monthly series (the head row holds `repeat_json`, the instances point to it by `series_id`), status PLANNED / PAID / CANCELLED, the bank line that paid it (`bank_tx_key`, unique). PAID comes only from the bank file. |
| `joya_audit_log` | Who did what. |

Dropped for this phase (owner, 2026-10-24): tasks, Instagram/Google inquiries, and CSV imports (menu, recipes and
order history are entered in the app). "What the system learned" is computed when asked, not stored.

## Integrations — what is real

**Allegro admin Local Data API** — live and read-only, for everything above. `ALLEGRO_API_URL` (default
`http://localhost:3021/local-api/v1`); the API answers **only on its own machine** (loopback, no proxy headers,
`Host: localhost`), so joya-hq must run next to the Allegro admin or reach it through an SSH tunnel. When it cannot be
reached, the pages say so (data page: `ALLEGRO_UNREACHABLE`; routes answer 502) — nothing is shown from a copy.
`/status` tells "not loaded yet" apart from days without sales (counted only up to Allegro's last loaded day).
**Days without sales are closed days** (owner 2026-10-27: the data is the real work — weekly closed days, holidays,
closed branches): sums, averages and the labor cost stand as they are; the AI may name these days but never calls them
missing data, and the data page shows them as a LOW note.
**Files in the chat** (owner 2026-10-31): a file dropped on a chat area (or picked with 📎) is read by the Allegro
admin's Upload files code (Allegro `POST /files/recognize`), the card shows what it is, and "Import" writes it to the
Allegro tables (`POST /files/import`, `client/FileDrop.js`, routes `/joya/files/*`). Joya keeps nothing. Every file goes
through the recognizer first (owner 2026-11-14: "the upload button = the same code as the admin's upload page"); only a
file the recognizer does not know can become a question's attachment (statement compare, below). Rights: the
chain admin = every file; a manager = the Tabit reports of their branches, no bank files; the accountant = only the
bank files of their companies' accounts. Employee lists and Micpal / Shiklulit files link to the admin page.

**The shifts themselves** (owner 2026-10-30): the `clock_rows` calculation lists every clock row of the Tabit report
(date, name, role, morning/evening, in, out, hours) for a person, a date or a shift. `employees` gives only totals.

**Attendance reports** (דיווחי נוכחות, owner 2026-10-30) = the Tabit Shift clock report only (`attendance_report`
calculation, `attendanceReport` in `src/services/attendance.js`). Its problems: open shifts (an entry without an exit,
an exit without an entry), no-shows (in the Tabit work plan that day, no clock times) and people who clocked in on a day
they were not in the plan. The plan comes from Allegro `/shifts/plan`; a day that was not over when the report was read
is not checked.

**A new employee** (owner 2026-10-29) = worked in the period and has no employee number in Micpal (= has not handed in
form 101 yet); employees marked as a contractor (עובד קבלן) are never new; the `employees` calculation with from/to marks them (`newEmployee`, `newEmployees`). The number comes
from the admin's `payroll_soft_ix` (linked by ID number); HQ gets only `hasPayrollNumber`. Settings → Connections checks the API; Settings → Locations (read-only) → "Read Allegro again now" clears the cache.

### Data map — table → admin API → AI calculation

Every number the AI gives comes from one AI calculation (`src/services/ai.js` CALCS), which reads one admin endpoint
(`src/services/source.js`), which reads one table in the `allegro` DB. Joya stores none of these (only its own `joya_*`).

| Topic | Table (allegro DB) | Filled by | Admin endpoint | AI calculation(s) |
|---|---|---|---|---|
| Sales: revenue, checks, diners, shifts | `bcom_orders` | Beecomm API, daily job | `/beecomm/orders/stored` | `sales_summary`, `sales_daily`, `sales_by_shift`, `sales_anomalies`, `shift_profile`, `shift_demand_recent` |
| Dishes sold | `bcom_items_daily` | Beecomm API, daily job | `/beecomm/items/stored` | `sales_by_dish` |
| **Income by payment method** (credit card + brand, cash, Wolt, 10bis, Sodexo…), tips, refunds | `bcom_payments_daily` | Beecomm payments report, daily job | `/beecomm/payments/stored` | `payments_summary` |
| Z reports, daily cash summary | `bcom_z_reports`, `bcom_cash` | Beecomm | `/beecomm/z-reports/stored`, `/beecomm/daily` | (data quality, labor %) |
| **Bank account**: money in/out, balance, deposits, checks (a cheque row carries the beneficiary from Hashavshevet: `payee` / `payeeSource`), transfers (a transfer row carries the payee from its details — `payeeRole` `to` = paid to it, `from` = money that came in from it, say "מאת" — and, when the bank's transaction status file was uploaded, `event`: the payee's bank account, who gave the order and when) | `bank_transactions`, `bank_events` | bank file + transaction status file on the Upload page | `/bank/transactions/stored` | `bank_summary`, `bank_transactions`, `cards_vs_bank` (with Beecomm payments) |
| Employees, roles, wages | `employees` | admin Employees page | `/employees` | `employees` |
| Clock times (who worked when) | `tabit_shifts` | Tabit Shift API, daily 06:30 / Upload page | `/shifts/raw`, `/shifts/by-shift` | `staffing_actual`, `staffing_forecast_week`, `labor_summary` (hours) |
| Payroll, labor cost | `payroll` (+ `tabit_shifts`, `bcom_cash`) | admin Shifts page (saved payroll) | `/payroll`, `/shifts/summary`, `/labor/daily` | `labor_summary`, `payroll_issues` |
| Branches, companies | `branches` + `shared/restaurants.json` | admin | `/branches` | the picker, `context.locations` |
| **The books** (Hashavshevet copy, `allegro_finance` DB): P&L, cash, suppliers, debts, trial balance, account cards, journal, bank reconciliation, invoices, cheques, VAT in the books, withholding, allocation numbers, exceptions, change history | `allegro_finance.*` (hash-sync, nightly) | hash-sync | `/finance/*` (`../finance_api_readme.md`) | `finance_status`, `pnl`, `cash_position`, `branch_costs`, `sales_vs_books`, `spending`, `aging`, `intercompany`, `trial_balance`, `account_card`, `journal_search`, `bank_reconciliation`, `bank_recon_report`, `bank_open_items`, `bank_match_suggestions`, `customer_invoices`, `account_statement`, `cheques`, `priority_cheques` (the Priority cheque file, before Hashavshevet), `cheque_archive` (the scanned cheques in Drive: names read from the picture, the bookkeeper's work list), `vat_summary`, `withholding`, `allocation_numbers`, `missing_invoices` (invoices not booked yet, channel by channel — first channel: the invoice agent's Drive index, flag written back into Drive), `payroll_check`, `exceptions`, `change_history` (`src/services/finance.js`) — chain admin only |

**Credit card vs members club (Beecomm, owner 2026-10-26).** "Credit card" = only **VISA, MASTERCARD, AMEX and DINERS** (and ISRACARD, DISCOVER, MAESTRO — owner, 2026-11-03) of
the credit type (אשראי). Every other brand of that type (PRIVATE LABEL BRAND - חבר…) is the
**members club** (מועדון חברים), except **Mishloha** ("אשראי - MISHLOHA", online orders paid by card): its own group
(owner, 2026-11-03). `payments_summary` always returns all three: `creditCards` / `membersClub` / `mishloha` per
location and `creditCardsTotal` / `membersClubTotal` / `mishlohaTotal`.

**Weekly and monthly sums.** The model never adds numbers itself, so a table per week or month comes from one
calculation with `group: "week"` (Sunday–Saturday) or `"month"`: `payments_summary` (`byPeriod`, `byPeriodTotal`) and
`bank_summary` (`byPeriod`). Every `payments_summary` period row carries the total, the three card groups, the brands AND
`types` = every payment type of that period with its charges (Wolt, תן ביס, מזומן, הקפה, Sodexo…; owner 2026-12-26: "all
the parameters by month from Beecomm" — before, a type per month was only the whole period's figure, and the Writer told the
user to ask month by month). **`cards_vs_bank`** follows how the card companies really pay (checked on Pasta Lina, Jun–Oct 2026):
- **Max** pays **VISA** (merchant numbers `002…`) and **MASTERCARD** (`007…`) every **Wednesday** for the Sunday–Saturday
  week before. Over 19 weeks the bank was **1.6% under** Beecomm = Max's fee. One week can be ±10–30% for one restaurant
  (a day paid a week late or early); the next week evens it out. Max's `008…` numbers pay once a month (28th), something else.
- **American Express** pays about twice a month (2nd and 8th) for the month before → compared **by month** (1.5–4.8% under).
- Not compared: the members club (חבר משרתי קבע / מועדון חבר, monthly, ~65–75% of Beecomm's club card), Isracard debits
  (fees, many small ones and a bigger one around the 2nd), Diners (no payer seen in the bank).
- `bankNotComplete` = the bank file does not cover those payouts yet.

**`card_income_week`** = the card money expected in a Sunday–Saturday week (default this week), from Beecomm and the pay
rules, in two parts: **credit cards** (VISA + MASTERCARD + DINERS of the week before, Max pays on Wednesday) and
**American Express** (owner, 2026-10-27: sales received on the 1st–15th are paid on the **2nd** of the next month, the
16th–end on the **8th**; a Saturday pay day moves to Sunday). Gross, before fees.

**Money that has two sources.** Card (and Wolt / 10bis) income is in Beecomm AND in the bank; the words of the
question decide, and the **menu area sets the default** (owner, 2026-10-26; rules in `runner/hq-analyst.js`,
"Which source"):
- **Performance** area → Beecomm by default; the bank only when the question says "in the bank / the account / deposited".
- **Bank** area → the bank by default; Beecomm only when the question says "at the register / sold / sales", a card
  brand, tips or the card forecast.
- **Manpower** → employees, clock times, payroll. **Stock** → order lists and items.
- **Accounting** (הנהלת חשבונות, owner 2026-10-31) → the register matched with the bank: card, Wolt and other money sold
  at the register vs what arrived in the bank, and the fees (`cards_vs_bank`, `payments_summary` + `bank_*`). For
  the chain admin and the accountant. **Since 2026-11-07 also the books** (below): profit and loss, suppliers, debts,
  trial balance, account cards, cheques, VAT in the books… — the chain admin only (owner's decision 1).
- No area (a page's chat):
  - **sold / charged at the register** (by brand, tips, refunds) = **Beecomm payments**
    (`payments_summary`): the day of the sale, gross.
  - **received in the bank account** (deposited by Max / Isracard / Amex / Wolt, when the money arrived) = **the bank**
    (`bank_transactions` / `bank_summary`): days later, in batches, after fees.
  - **not clear which** → **both**.
- **A comparison** (card sales vs what arrived in the bank) → both, in any area. The answer gives the two numbers
  apart and explains the difference (timing and fees), never their sum.
- **Revenue** = `sales_summary` (Beecomm orders). Money in the bank is not revenue.
- **Wages** (the rate per person or role) = `employees`; **labor cost** in money over a period = `labor_summary`.

The staffing plan is exported as a **CSV for Tabit**. Nothing is sent to a supplier, Tabit, Instagram or Google.


**The income for VAT (owner, 2026-12-26)** — calc `vat_report` (`src/services/vatIncome.js` fetches, `src/lib/vatIncome.js`
adds up, the rules in `src/lib/vatRules.js`; all pure parts tested in `test/test_joya_lib.mjs`). Three sources, every number
WITH VAT ("later we will deduct the VAT"): (1) Beecomm (`/beecomm/payments/stored`, the Z, paid − refunded, no tips) — the
credit cards (VISA, MASTERCARD, AMEX, DINERS, ISRACARD, DISCOVER, MAESTRO of the type אשראי, each brand apart), 80% of the חבר
payments (both "PRIVATE LABEL BRAND" brands; the other 20% is Hever's commission, which Hever does not invoice) and the cash
(type 2 מזומן); every other Beecomm type (Wolt, הקפה, מולטיפס, תן ביס, Sodexo, cheques, Mishloha…) is ignored — it is
invoiced, so its VAT comes through the invoices — and listed under `ignored` with its amount; (2) the invoice archive in Drive
(`/invoices/drive`, income, party wolt / וולט): the invoices we issued to Wolt in the month; (3) the books (`/invoices`, customer
invoices ע and credit notes חז): every customer invoice of the month grouped by the customer — except the register postings
(kind `register`, the monthly Z: counted through Beecomm) and the Wolt income accounts (Wolt comes from the archive), both
reported apart and not added. `income.total` = cards + 80% חבר + cash + Wolt + customers; `vat` = 18/118 of it; `beforeVat`.
Per company and month, with a total per month. The answer is called "הכנסות למע"מ" (owner: "be precise — the request is
income for VAT"). `detail: true` ("מפורט") = the detailed report: also every card brand and חבר in full, the 20% and after
it, and each channel (Wolt, תן ביס) in four lines — the sales as Beecomm records them (`x.beecomm`, the payment type in the Z,
gross), the books' invoices (`x.books.total`), the archive invoices missing from the books (`x.archive.missing.total`) and the
difference (`x.deduction`, `deductionPct` = what the channel kept; owner, same day: "see the Wolt as it comes from Beecomm and from
the accumulated invoices — the deduction of Wolt"); the regular report = the cards, חבר after the 20%, the cash, Wolt, תן ביס and
the customers. In both the customers are ONE ROW
PER CUSTOMER (count, total) — never an invoice-by-invoice table (owner, same day); `invoices: true` brings the invoice rows
(under each customer, the Wolt invoices with their links) only when the user asks for the invoices themselves, for the file. The books and the archive are for the chain admin (a
part that gave no answer is named in `incomplete`; the Beecomm part still answers). Before this day (2026-11-03 / 11-09) the
report was Beecomm only: all payments in the Z minus the הקפה payments minus 20% of חבר.
**The VAT report (owner, 2026-12-26: "the VAT report = the VAT output minus the VAT input")** — calc `vat_statement`
(`src/services/vatStatement.js` runs the two reports below together, `src/lib/vatStatement.js` composes; tested in
`test/test_joya_lib.mjs`): per company and month the income for VAT with VAT (`vat_report`) and the VAT inside it (18/118 = מע"מ
עסקאות), the expenses of the month with VAT (`vat_input`) and the input VAT the accountant posted (מע"מ תשומות, the real number), and
the VAT to pay = output − input (with 18/118 of all the expenses as a reference). Short = the report table with the income parts and
the expense groups in one line each; detailed = both reports' detailed tables, then the report table. It carries both reports and
their warnings. Words: "דוח מע"מ", "מע"מ לתשלום", "כמה מע"מ לשלם"; one side alone → `vat_report` / `vat_input`. Chain admin only.
**Several months (owner, 2026-12-26: "a report over several months, calculated and shown per month")** — all three take any range of
whole months in ONE calc ("רבעון", "שנת 2026", "ספטמבר–נובמבר"): every month is computed on its own (`companies[].months[]`,
`total[]` = all companies per month) and the Writer shows one column per month, never a period sum unless asked. The task's deadline
for these calcs is 3 minutes instead of 1 (`SLOW_CALCS` in `runner/runner.js`; the chat shows the progress meanwhile), and the
Beecomm months are fetched four at a time (`source.js` `byMonth`).
**Closed restaurants and old months (owner, 2026-12-26: "the VAT reports for April–June 2025 must include Herzliya")** — the VAT
reports take every restaurant of the companies in scope, closed ones too (`vatScope` in `ai.js`; the picker and the planner keep only
the open ones, right for today's numbers and wrong for a past VAT period), unless the question names restaurants. Beecomm holds
Herzliya's payments from 1 April to 21 June 2025.
**Wolt and תן ביס (owner, 2026-12-26 evening: "first pick all the income invoices for those customers, then check the archive for
invoices missing from the books and add those; in 10bis only: no income invoice and no archive invoice → just use the Beecomm
numbers")** — each channel is its own line (`wolt`, `tenbis` on every month row; `lib/vatIncome.js` `channelLine`): the channel's
invoices in the books first (`books.total` — its customer accounts and its income accounts, named Wolt / תן ביס in the account or the
description; an exact repeat of a posting is counted once and named in `books.repeats`), plus the archive invoices with no match in
the books (`archive.missing`; the tracking page's rule: the allocation number, else the number with 3+ equal last digits + the date +
the sum; `source` books / archive / books+archive). When the books post the channel as a monthly summary (the register-group Wolt
income accounts, one posting per restaurant: `books.summaryPostings`), no archive invoice can be matched one by one, so the part of
the archive total above the books' total is added instead (`archive.missing.byTotals` true, `missing.count` null, `missing.total` =
the difference, 0 when the archive is not above the books; owner 2026-12-27) and `gapArchiveMinusBooks` (archive − books) shows the
difference for the bookkeeper. תן ביס only: nothing in the books and nothing in the archive →
the Beecomm תן ביס payments stand in and leave the ignored list (`source` beecomm). Wolt with nothing is 0 (`source` none) and the
answer names the Beecomm Wolt amount — so a 2025 month, where Wolt was posted only as bank receipts and the archive did not exist
yet, shows Wolt 0 with that note (before this rule the Beecomm Wolt payments stood in). `x.beecomm` / `deduction` / `deductionPct`
keep the comparison with Beecomm for the detailed report. The archive is read for the parties wolt / וולט / תן ביס / 10bis.
**The input VAT (owner, 2026-12-26)** — calc `vat_input` (`src/services/vatInput.js` reads three Finance API reports in parallel,
`src/lib/vatInput.js` adds up; tested in `test/test_joya_lib.mjs`): the supplier invoices and credit notes of the month from the
books (`/invoices?side=supplier`, with VAT) by expense group and, detailed, one row per supplier (the invoice rows only with
`invoices: true`, for the file); the input VAT the accountant posted that month (`/vat` → `inputVat`, the real number) with 18/118 of
the expenses as a reference only (not every expense carries VAT); and the Drive archive against the books (`/invoices/tracking`:
the allocation number, else the number + the date + the sum) — every invoice that is in the archive and NOT in the books is the
alert the answer opens with ("notify me": their VAT is missing until the bookkeeper enters them), with the tracking page button.
Chain admin only. Words: "מע"מ תשומות", "תשומות", "input VAT"; "מפורט" = detailed. The report also carries `duplicates` — the
documents entered more than once in the month (below) — as a second warning after the archive alert.
**Invoices entered more than once (owner, 2026-12-26)** — calc `invoice_duplicates` over the Finance API `/invoices/duplicates`
(`finance_api_readme.md` use case 28): one row per document (the same supplier account + the same number, אסמכתא 2 else 1, + the
same amount) with `count` = how many entries hold it, every entry's dates, `extra` = the amount entered too many times; `all: true`
= every distinct document with its count; `dateField: entryDate` = the period by the day the entries were keyed in ("הוזנו
באוקטובר"). Born from request #512 (2026-12-26): "which invoices were entered twice in October and how much input VAT does it
reduce" made the planner pull four calcs (402 supplier invoices, 100 shown) and the Writer timed out after 150 s trying to find the
pairs by eye; the books' API counts in a second. October 2026: 30 documents, 31 extra entries, 317,598 with VAT.
**The books (owner 2026-11-07)** — the accountant's bookkeeping in Hashavshevet, copied nightly by `hash-sync` into the
`allegro_finance` database and served by the admin's **Finance API** (`/local-api/v1/finance/*`, `../finance_api_readme.md`,
built and deployed 2026-11-07). Joya reads it through `source.finance()` / `source.financeCompanies()` and the
calculations in `src/services/finance.js`, **per company** (a finance company is linked to an Allegro company key by
`/finance/companies`; today only Pastalina is loaded — the other companies answer "no finance data yet"). Nothing is
stored or computed here: every number is the admin's. **Chain admin only** (decision 1; the accountant may get them later
by adding them to `ACCOUNTANT_CALCS`). The default source for accounting words in the הנהלת חשבונות area, and the
source in any area when the question says "בספרים" / "from the books"; "הכנסות" alone stays Beecomm. Every result has
`companies[].warnings` from the admin, `high` first: no salary expense in 2026, income not posted after August 2026, a bank
gap of 6.16 million, supplier balances that look wrong, "not checked by the accountant yet" — the writer puts a `high`
warning as a "⚠" line next to the numbers it affects (WRITE prompt, "The books"). **Supplier invoices as the books hold
them** (owner 2026-11-09, calc `supplier_invoices`, `GET /finance/invoices?side=supplier`): the invoice date, the entry
date (`entryDate`, the day the bookkeeper keyed it in), supplier, number (the last digits, as Hashavshevet keeps it),
amount with VAT (a credit note minus), the expense account and the batch — "חשבוניות ספקים / הוצאה שבספרים", "תאריך
הזנה ותאריך הוצאה"; never `missing_invoices` for it (that one compares Drive with the books). Amounts are without VAT except supplier
invoices, customer invoices and cheques. `vat_summary` (the books) is not `vat_report` (Beecomm). An account named by
text (`q`) that matches several accounts comes back `ambiguous` with the matches, and the answer asks which one. The
accounting menu suggests 8 more questions for the chain admin (`joya.area.accounting.s9`–`s16`). **The latest invoices the agent found (owner
2026-11-22)**: `latest_invoices` — "תראה לי את החשבוניות האחרונות": the invoices the invoice agent found in the mailboxes,
newest found first (by the time it found them, not the invoice date), for every company and the unmatched ones; from the
admin's `/finance/invoices/drive-latest`. **The invoice archive in Drive (owner 2026-12-03)**: `drive_invoices` — browse, find and open the
files the agent keeps (`<company>/<expense | income>/<supplier or customer>/<number>.pdf`; the admin's `/finance/invoices/drive`): nothing →
the companies, a company → its suppliers / customers, a party / a number / words → the files, each opened through Joya
(`/api/joya/invoices/file/:id`, the chat shows buttons); menu item "ארכיון חשבוניות" → page `/invoices` (`client/pages/Invoices.js`) walks the
same tree with a search box; eval `di-*`. **Missing invoices
(owner 2026-11-08)**: `missing_invoices` — "which invoices are not booked yet" is one question with several CHANNELS to
look in, and the answer is one part per channel (`channels[]`, each with its title); the user asks about missing
invoices, never about a channel. First channel `drive` → `/finance/invoices/drive-check`: the invoices the invoice agent
filed in the accountant's Google Drive (every invoice that reached the mailbox) against the books — counts and totals
per status (booked / pending / not_booked / amount_differs / no_account), the rows asked for, and the match written back
into Drive (`books.matched`) by the admin. More channels later (`otherChannels`: bank debits with no invoice in the
books, supplier statements) are added in `INVOICE_CHANNELS` of `src/services/finance.js`. Eval fixtures `f-drive-*`,
`f-missing-*`. Eval fixtures `f-*`
(kind `ACCOUNTING`, 21 questions) + `f-pnl-general-area`; the fake API serves made-up finance shapes
(`scripts/fake-allegro.mjs` `FIN_ROUTES`: companies, status, pnl, cash, aging, trial-balance, ledger, bank/report).

**The detailed bank reconciliation report** (דוח התאמת בנק מפורט, owner 2026-11-07: "I want it in the Joya HQ") is the
admin's report (`admin/server/modules/bankRecon.js`, Hebrew RTL HTML + Excel) served to Joya by the Finance API
(`/finance/bank/report?company&account&from&to&format=json|html|xlsx`, `/finance/bank/report/accounts`). Two ways in,
chain admin only: the page `/accounting/bank-recon` (not in the menu: asked in free language in the accounting chat, suggestion "תכין לי דוח התאמת בנק מפורט לחודש שעבר", and opened from the buttons under the answer; picks the
account and dates, shows the admin's HTML in a frame, offers the Excel and a print tab — Joya routes
`/api/joya/finance/bank-recon[/accounts]`, `source.financeBankReport*`), and the calc `bank_recon_report` in the chat
("תכין לי דוח התאמת בנק מפורט לאוקטובר"): the summary that ties the bank balance to the book balance, the biggest rows of
each section, and the buttons "פתח את הדוח המלא" / Excel under the answer (`AskBox.js` `BankReconFiles`). Nothing is
computed or stored in Joya.
**Noise and to-handle** (owner 2026-11-15): two opposite moves with the same name and amount within 90 days (an entry
and its cancellation) are noise — tagged by the admin (`shared/bankReconNoise.js`, `noise.rule` reversal, `noise` counts
in the calc's result); the report page starts with them hidden and a button "הצג גם את הרעשים" shows them; in the chat
"בלי רעשים" / "רק מה שבאמת פתוח" → calc param `noise: "hide"` (the API leaves them out). A cheque not cleared more than
60 days after its date is NOT noise but work to do (`todo.rule` stale_cheque, `todo` counts): the page shows a red
"לטיפול" box, the chat always mentions them, no filter hides them. The summary always includes both.
**Filters** (owner 2026-11-13): the report can be cut by the type of movement (`kind`: cheque, transfer, card,
direct_debit, deposit, fee, authorities, salary, other), by one supplier / payee (`party`: the account key or a part
of the name), by a text (`q`), an amount and the sections — in the chat ("בדוח התאמת הבנק תראה לי רק את השיקים",
"מה לא מותאם מול חצרי א.ב ארזים", "רק השורות עם המילה זיכוי"; the planner puts them in the calc's params) and on the
page (two pickers, "סוג תנועה" and "ספק / מוטב", filled from `/api/joya/finance/bank-recon/facets`; a text filter is
for the chat only, by the owner's choice). The admin server does the filtering (`shared/bankReconFilter.js`, Finance
API `/finance/bank/report?kind&party&q&amount&sections`), so a big report costs the AI nothing: the answer gets only
the matching rows, `filter.label`, `filtered[section]` = kept of all, and the summary of the whole account. Eval
fixtures `f-bank-recon-filter-*`.
**Only the period's rows** (owner 2026-11-18, "a report for 2026 showed tons of 2025 data"): the sections hold only the rows dated
in the asked period; the older open rows are counted in the summary and named in one line, and "כולל תנועות ישנות" brings them back.
**Old unpaid cheques — section 3ג and the Hashavshevet import file** (owner 2026-11-18): cheques not cleared more than 60 days after
their date have their own section in the report. On the page, "בחירה" in a section shows a checkbox per row (select all, the filters
apply); in 3ג each row has an action (בוטל / חזר מהבנק / להשאיר) and the buttons export a Hashavshevet import file with the cancellation
moves (Excel with the defined name `jurnal`, or movein.dat) — the bookkeeper imports it in חשבשבת (כללי › ממשקים › יבוא תנועות הנה"ח). In
the chat the report names the 3ג count and sum as work to do and points to the page; it never writes journal moves itself.
**The card next to every line** (owner 2026-11-18): the admin's report gives every line the כרטסת (the Hashavshevet account) to book it
on — from the books, an account with that name, the employees (one shared card, 450001 "עובד", found through the admin's employee tables,
Priority's employees supplier or past journal entries; a person's name with no card at all is a guess to check), or the bank text's past matches.
The page shows a "כרטסת" column with the employees card in blue; the chat writes "כרטסת: עובד (450001)" after the payee, "לבדיקה" on a guess.

**Payments (תשלומים, owner 2026-11-07: "a new section on the main menu … pay to someone now / in the future, see the
payments for today / week / upcoming to feed the bank, move a payment, later side by side with the cash flow").** The
only Joya-owned finance data: the planned **bank transfers** of a company (`joya_payments`, `src/services/payments.js`),
chain admin only. Main-menu area `/payments` (`client/pages/Payments.js`): the board on top (tabs היום / השבוע / 30 יום /
הכל; groups overdue → today → this week → later → paid → cancelled with totals; the company when there are several;
"the bank file is loaded up to …") and the area's chat under it (context `AREA` 6, suggestions `joya.area.payments.s1`–`s6`).
The board is read-only: everything is said in the chat, in any area — "תשלם לאבי כהן 5,000 ₪ ב-15 בנובמבר", "תעביר
עכשיו …", "בשבוע השני של דצמבר תשלם לבעל הבית 20,000", "כל חודש ב-10 לחודש …", "שלם לאימפורט 20 אלף ב-5 תשלומים בשבוע
ה-3 בכל חודש" (= 5 payments of 4,000, `repeat.count`; the series closes after the 5th: `until`), "תזיז את תשלום #12
ל-20.11", "תשנה את הסכום של תשלום #12 ל-6,000", "תבטל את תשלום #12" → the planner's `payments` list
(`CHANGE_FORMATS.PAYMENTS`: add / move / amount / cancel; dates look forward, "now" = today, a day without a month = the
next such day) → `checkOps`
(a past day or week is refused; a known payee in another spelling takes the known spelling, `context.payees`) → proposal
`PAYMENT_OPS` with one text line per change → **Apply** → `applyOps` (audit `PAYMENT_ADDED / MOVED / AMOUNT / CANCELLED`).
A "week of the month" is a window: week 1 = days 1–7, 2 = 8–14, 3 = 15–21, 4 = 22–end. A monthly series is made
`HORIZON_MONTHS` (12) ahead and topped up when the board is read; "scope: series" moves the rule / changes the amount /
ends the series from that month. Reading: calc `payments_due` (from, to, status) → "מה צריך לשלם היום / השבוע?".
**Paid only from the bank file**: when the board or the calc is read, `matchWithBank` takes the company's debit lines
from the admin (`/bank/transactions/stored`, operation codes 485 transfers and 515 standing orders, never 473 fees),
and a PLANNED payment becomes PAID when a line of the same amount, dated 7 days before the due day to 21 days after
the window, carries its payee's name after "לטובת:" (or a standing order's action text) — else when it is the only
such line of the only such payment; two payments of one amount with unnamed lines stay open and the board shows
"יש בבנק שורה בסכום הזה — זה התשלום הזה?" with a confirm button (`POST /joya/payments/:id/match`). A bank line pays one
payment only (`bank_tx_key` unique). OVERDUE = a planned payment whose window passed with no bank line. The company:
the picker's, the one the question names (`companyKey`), or the one company with a bank account. Routes (admin):
`GET /joya/payments?company&from&to&status`, `GET /joya/payments/payees`, `POST /joya/payments`, `PATCH /joya/payments/:id`,
`POST /joya/payments/:id/cancel|match` — the same `checkOps → applyOps` path as the chat. The board is a grid with a free
`side` slot: **the cash-flow panel will sit next to the payments there** (owner: remember it for the cash-flow work).
Tests: `test/test_payments.mjs` (windows, month ends, series, name matching, the two-pass bank match, the ops); eval
fixtures `p-*` (kind `PAYMENTS`, context `contexts.json` → PAYMENTS with `payees`; `expect.payments`).

## Permissions

- Login = an Allegro admin user (e-mail + the admin password, status `active`). The session is a JWT in the
  httpOnly cookie `joya_session` (7 days), signed with `JOYA_SESSION_SECRET` and audience `joya-hq`, so a token
  of another app never passes. A user made inactive in the admin loses Joya access at the next request.
- The AI runner calls `/api/joya/ai/runner/*` with `X-Joya-Key` = `JOYA_API_KEY`; with no key set, only loopback
  callers pass.
- Joya access comes from the Allegro role: `admin` → `CHAIN_ADMIN` (all locations, settings, chain-wide and
  mandatory rules, users), `restMngr` → `LOCATION_MANAGER` of the user's `restaurants` (Allegro branch ids, `*` =
  all); both with payroll access (wages, payroll lines, labor cost in money). `accountant` → `ACCOUNTANT` of the
  user's `restaurants`: only the Accounting area — its chat (`/joya/me`, `/joya/locations`, `/joya/ai/ask|requests`;
  every other route is 403, `limitAccountant`) and only its calculations (sales, payments, the bank of those
  companies); no payroll. In the Allegro admin this role has no handler, so it sees no admin data. Any other role: no access. Users
  and rights are kept **only** in that JSON file (owner, 2026-10-24) — no Joya table or file of users. Every route checks the location it touches; lists are filtered to the user's locations; the AI
  calculations run with the asking user's access.
- The top bar has one picker: each company, with its restaurants indented below it. Each location's company is the
  Allegro branch's `company` (from `/branches`, not stored). An admin may pick "all companies" (when there are
  several) or a company line (all its restaurants), and a page then covers those locations; for a manager the
  company lines are headings only.
- A chat question carries the picker choice: `locationId`, or `companyKey` (kept in `joya_ai_requests.meta_json.scope`).
  The runner sees it as `request.scope` (kind, the restaurant's / company's name, `locationIds`) and gives both the
  planner and the writer a `<scope>` sentence every turn (`runner.js` `scopeLine`, owner 2026-11-23: "the prompt refers
  to this restaurant or company unless it is specified differently"): the question is about that restaurant or company
  unless it names another one or "all branches", and the answer names it in its first line. A calculation with no
  location of its own runs on it too (`scopeIds` in `ai.js` `compute`).

## Replenishment — how the recommendation learns

Not perpetual inventory: the system never knows current stock and never says it does.

**Learning examples** are the location's *final* order lists (newest `historyLists`, default 8): `ORDERED` lists
weigh 1, approved-but-not-marked-ordered weigh `approvedOnlyWeight` (0.5), and newer lists weigh
more (half-life `halfLifeLists` = 4 lists). A final list includes the manager's changes and added items, so every
edit becomes part of the next recommendation — no model retraining. Learning is **per location**.

Per item, `lib/recommend.js` keeps plain numbers (computed from the final lists when asked, shown on "What the
system learned"): times ordered, median days between orders, weighted median quantity, the
**sales ratio** (quantity ordered ÷ units sold of the dishes linked to the item since the previous order — only
when every day of that window has POS data), and how often the manager removed it when suggested.

Quantity, first that applies: `SALES_RATIO` (≥ 3 ratios: ratio × linked dish units sold since the last order) →
`HISTORY_MEDIAN` (≥ 2 past quantities) → `RECIPE_ESTIMATE` (only when every linked dish has a recipe quantity in a
convertible unit; always LOW confidence, labelled an estimate) → `NONE` (quantity left empty for the manager).
Due: a shortage reported since the last order, or days since the last order ≥ `dueFraction` (0.8) × median
interval. A shortage raises the quantity by `shortageBumpPct` (15 %). An item removed in ≥ 75 % of the lists that
suggested it moves to "check". Sections: `SUGGESTED`, `CHECK` (decision or quantity for the manager), `NOT_DUE`.
Every line stores its basis (reasons, calculation, examples with weights) and the page shows it.

What it does **not** assume: a final list is how this manager orders, not proof of consumption; no shortage report
does not mean the order was right (no quantity is ever lowered for that); ingredients without recipe quantities
link dishes to items but never produce a "consumption" number. With too little history the list is partial and the
manager completes it; approval is refused while a kept line has no quantity.

All numbers above are in `joya_settings.replenishment` (Settings page).

## The icons on top of every table

Owner 2026-12-02: "small icons on top of every table — copy the HTML of the table with the style embedded, so I can paste it in
an email; xl: download an Excel file; google sheet: create a sheet in Drive on click and open it in a new tab". Every table in
Joya (the chat's answers, the pages' tables, the bank reconciliation frame) carries three small icons: **copy** puts the table in
the clipboard as HTML with its colours, borders and fonts written inline — every cell carries the background seen behind it on the
screen (Joya's dark page when the cell itself is transparent), so the light text stays readable in a white email — so Gmail / Outlook keep the look, and as plain text
with tabs for a plain editor; **Excel** downloads the shown table as an .xlsx (numbers and days become real numbers and dates,
a total row bold); **Google Sheet** opens a new tab and fills it with a new sheet made in the owner's Drive folder. Nothing is
stored in Joya. Code: `shared/tableTools.js` (browser), `client/TableTools.js`, `src/services/tableExport.js`.

## Employee numbers in the payroll software (מספר עובד במיכפל / בשקלולית)

Owner 2026-12-02: "add an API to cross an employee name with its Micpal number, and let the HQ use it". The admin's Local
Data API `GET /employees/payroll-numbers` (`local_api_readme.md`) crosses the payroll software's own employee list
(`payroll_soft_ix`, loaded on the Shifts page) with Allegro's employees — by the ID number, else by the name (a guess).
Joya: calc `employee_number` (`src/services/ai.js` `employeeNumber`, `source.js` `payrollNumbers`; payroll access only):
"מה המספר של ברונו במיכפל", "מי זה עובד 713", "Cohen" (any spelling — words, then the sound of the name), "מי בלי מספר
מיכפל" (`all: true`, `linked: "0"`). The answer is one line for one person (name, number, software and company, "לפי
השם בלבד" when linked by the name only), a short table for several, "no number yet = no form 101" for an Allegro
employee without one. No ID numbers anywhere.

**The number on every employee list, always** (owner 2026-12-03: request 399 listed 17 people who left Raanana with the number of
only one — the rows carried a yes/no flag, and the whole cross list was cut to 500 rows). Every row of the `employees` calc
carries `employeeNumber` (the admin's own link by the ID number, else the cross list's link — by the ID number, or by the
name only, `numberBy` "name" = a guess) and `payrollSoftware` (מיכפל / שקלולית by the branch's company); the writer always
adds a column "מס' עובד במיכפל" (or בשקלולית), "—" when there is none, "?" after a name-only match.

**Manpower changes** (owner, same day: "when asking for manpower changes — the ones who left and the new ones in the last month
— provide only the name and the Micpal number"): calc `staff_changes` (`lib/staffChanges.js` pure + `ai.js` `staffChanges`;
"מי עזב ומי חדש בחודש האחרון", "who left", "worked in October and not in November") compares the month with the month before
it by the Tabit clock times: `left` = clocked in the month before and not in the month, `new` = the reverse, each row with
the name and the number (a clock name with no employee record: `inEmployees` false). The answer is two tables of exactly
two columns — עובד, מס' עובד — and the counts; "left" is by the clock times, not a resignation on record. Default month = the
last full month. Tests `test/test_staff_changes.mjs`; eval `a-staff-changes-*`.

## Staffing — rules, demand units, proposal

Demand units (`lib/demand.js`), from Bikum checks. An **order = one POS check**, counted when it is *opened*:
`DINERS_PER_SHIFT`, `DINERS_PEAK_HOUR` (busiest clock hour of the shift), `CONCURRENT_DINERS_PEAK` (most diners
seated at once, sampled every 15 min, needs check close times), `ORDERS_PER_SHIFT`, `ORDERS_PEAK_HOUR`. More than
20 % of checks without a diner count → diner units are unknown, not 0.

Forecast: median of the same weekday and shift over the previous `historyWeeks` (8); days without POS data are
left out and listed. Rules (`lib/staffingRules.js`): `FIXED`, `MIN`, `MAX`, `RATIO`, `STEPS`, `PEAK_EXTRA` (extra
people for a window when peak demand passes a threshold), each with a demand unit, scope (location / shift / days),
optional role start/end times and a `mandatory` flag. The most specific rule of each type wins; RATIO and STEPS →
the larger. Unknown demand → the minimum only, never "0 staff". Roles no rule covers use the **baseline** (existing
staffing examples). The output is roles, headcounts and hours — no names.

**Learning from edits** never changes a rule: when the approved plans differ from the proposals in the same slot in
the same direction in ≥ 3 of the last 4 plans, the proposal applies the median change and says so ("you added 1
in 3 of the last 4 weeks; rule result 2"), never below the mandatory minimum. Manager edits below a mandatory
minimum are refused (422 `MANDATORY_MIN`); chain-wide and mandatory rules are changed only by the chain admin.

### Learned staffing (no plan, no rules) — `src/lib/shiftModel.js`, `services/shiftModel.js`

The chat's "how many employees per shift next week" (`staffing_forecast_week`) and "what does an average
shift look like" (`shift_profile`) need no plan and no stored rule. From the last `profileWeeks` (8) weeks:
- **Profile:** per weekday × shift, the diners (sit-down checks, order type 1) and deliveries (every other
  check) as an exponential moving average (EMA) over the weeks, span `profileEmaWeeks` (4): each newer week
  weighs α = 2 / (span + 1) = 0.4, so the profile follows the season quickly. Morning = checks opened before `shiftSplit` (17:00), evening = from it (after midnight = the
  evening of the business date).
- **Ratios:** per Allegro role name and shift, diners ÷ people, from the shifts that have both sales and staff
  (Allegro `/shifts/by-shift`, computed by the Allegro admin from the Tabit clock times). Kitchen roles
  (`kitchenRoles`, or a role mapped to `cook`) count 1 delivery as `deliveryAsDiners` (1) diners. A role
  with ≥ `minWeekdayShifts` (3) shifts on a weekday also gets that weekday's own ratio (a busy Friday serves
  more diners per person than a quiet Monday). Every Tabit role counts, trainees too; Rosh Pina has no roles
  in Tabit, so its forecast is one total (`בלת"מ`).
- **Forecast:** people = profile load ÷ ratio (the weekday's when learned), rounded to the nearest, at least 1
  — only for roles that worked in ≥ `minPresence` (50 %) of those weekday shifts (a rare role's ratio comes
  from its few shifts, so it would add a person to every shift). The result lists the usual headcount next to it.
Settings (`joya_settings` 'staffing', all optional): `profileWeeks`, `profileEmaWeeks`, `shiftSplit`, `deliveryAsDiners`,
`minPresence`, `minWeekdayShifts`, `minHoursInShift`, `kitchenRoles`. Without `/shifts/by-shift` (older Allegro) or with no clock
times, the answer gives the expected diners only and says why.

**Past shifts** (`staffing_actual`, `actualStaffing`): "how many diners per waiter did we have", "were we over-staffed
last week". For a past period (up to 92 days) per date × shift and role: the people and hours from the Tabit clock
times, diners per person (kitchen roles + deliveries), and `needed` = the load ÷ the role's usual ratio, learned the
same way from the `profileWeeks` weeks ending at the period's end (at least the period itself); `diff` = people −
needed. Always a summary per role × shift (diners per person, min/max, shifts over/under) and the 10 shifts most over
and most under; the shift-by-shift detail only for periods up to 14 days. An optional `role` keeps one role.

## Asking in words

**The text field** (owner 2026-12-03: "remove the suggestions and the history-based list under the text field; a grey
suggestion instead"): no dropdown any more. The ↑ / ↓ arrows scroll your own past questions of this section (accounting,
manpower… = the chat's context), newest first, like a terminal; ↓ past the newest brings the draft back. While typing, a past
question that starts with the text is drawn in grey after it, and Tab turns it into the real prompt; a past question that
only holds the typed words is offered as a "Tab:" line above the field; Esc hides the suggestion. The section's fixed
questions are searched after the history. `client/HistoryField.js` (also in the other chat boxes, `AskBox.js`), rules in
`lib/promptHistory.js` (tests `test/test_prompt_history.mjs`), history from `GET /api/joya/ai/history?contextKind=&contextId=`
(the user's distinct questions of that chat, up to 300).

While the server works on a question the chat shows a small bubble with three dots that blink one after the other, like
WhatsApp's typing sign (owner 2026-12-03; `AskBox.js` `typing`, the old text stays as the bubble's tooltip and screen-reader label;
no movement when the system asks for reduced motion).

`POST /api/joya/ai/ask` → the runner plans calculations from `services/ai.js` `CALCS` (sales, labor, demand,
plans, lists, quality, payroll issues…), **joya-hq** runs them with the user's access, the runner writes the answer
from the results, and numbers in the answer not found in the results are listed (`meta.unverifiedNumbers`, shown as
a warning). Arithmetic the writer shows in brackets — "4,000 ₪ (= 20,000 ÷ 5)" — is checked and then counts as found
(owner 2026-11-08: "calculate when it is needed", the first hard rule; see below). A change request becomes a validated proposal (same checks as the UI) that is saved only on **Apply**,
logged `via = 'CHAT'`. "Recalculate with …" is a what-if: the stored rules do not change.

The main menu (since 2026-10-23) has three areas, each one a chat: **מלאי ורכש** (`/stock`), **כח אדם** (`/people`),
**ביצועים** (`/performance`) — `client/pages/Area.js`. A question asked there is a request with context `AREA` and
context id 1 / 2 / 3 (`ai.js` `AREAS`), so each area keeps its own
history. While the user types, the chat box suggests questions of that area (strings `joya.area.<area>.sN`) and
the user's own past questions. The detailed pages keep their routes but are not in the menu; Settings is at the
bottom of the menu for a chain admin.

**Chat paging (owner, 2026-11-04).** A chat area opens with its newest 10 questions; scrolling to the top loads the
10 before (`GET /api/joya/ai/requests?…&limit=10&beforeId=<oldest shown id>`), up to 100. The server keeps only the
newest 100 of a chat (`ai.js` `CHAT_KEEP`, `pruneChat` after each new question; one still being answered or with a
change waiting for Apply is kept).

**Chat history (2026-11-04).** Each question gets the earlier questions of the same chat as `<history>` (the same
user and chat; GENERAL also the same restaurant): up to `HISTORY_MAX` = 3 answered questions of the last
`HISTORY_HOURS` = 3 hours, oldest first, with their calcs + params; the writer also gets their answers, cut to 1,200
characters (`ai.js` `chatHistory`, `runner.js` `historyBlock`). So a short follow-up ("and last year?", "ובחיפה?",
"per day") keeps its period, restaurants and topic and runs the calcs again; a question that stands alone ignores it.
Numbers are never taken from history. A deleted question leaves the history.

**Live chat sessions (2026-11-08).** On top of that, the runner keeps each chat's conversation alive in the model
(`runner/session.js`, see `runner/README.md`): the questions of one chat go to the same `claude` processes, so the
model remembers the whole chat — also a question 10 questions back ("explain the 298K debit" after a trial balance and
several other questions). `<history>` is now only the start of a new session (after 30 minutes with no question, a
deleted or re-asked question, a runner restart or a deploy).

**The performance menu (owner, 2026-11-04)** — the ביצועים area suggests only three reports:
- **Weekly performance report** → calc `month_vs_last_year` (`analytics.monthVsLastYear`): per restaurant and for the
  chain, this month's average income per day (up to yesterday) vs the same month last year, the change in %, and the
  income of both months (last year: the whole month). From `/beecomm/daily` (the admin's `bcom_cash`, since 2024; total
  = the Z total, no tips). Only days with income count (closed days are left out).
- **Waiter performance** → calc `waiter_performance`: per waiter (the Beecomm order's `creator`, who opened it) orders,
  income without tips, tips and tips %; Wolt / online orders have no waiter and are shown apart.
- **Daily dashboard** → calc `daily_dashboard`: per restaurant and in total the income (Z total), diners, income per
  diner (orders with diners ÷ their diners — as Beecomm counts it) and refunds (זיכויים). Today comes **live**
  (`/beecomm/z-reports`, `/beecomm/orders`); before anything is sold today, yesterday live. Live needs
  `BCOM_BO_API_KEY` + `BCOM_BO_REFRESH_TOKEN` in the admin's `.env` — **missing on the production server
  (2026-11-04)**; until they are added the dashboard shows the last stored day and says so.
Without `locationIds`, these three leave out the closed restaurants.

**The manpower menu (owner, 2026-11-04)** — the כח אדם area suggests only four items:
- **Active employees** → calc `employees` with this month (the 1st up to today): the people with clock times this month.
- **Employee wages** → the same calc: each person's wage type, wage and the rate per role.
- **Payslip Excel** and **Export to Micpal** → calc `payroll_files` (`ai.js` `payrollFiles`): per restaurant the last
  SAVED payroll month (a named month when one is asked; a month is saved only after it ends), the employees saved and
  when. The chat shows two download buttons under the answer (`AskBox.js` `PayrollFiles`) →
  `GET /api/joya/payroll/files/tlush.xlsx|import.xlsx?locationId=&month=` (payroll access + the location; audit
  `PAYROLL_FILE_DOWNLOADED`) → the admin's Local API `/payroll/tlush.xlsx` / `/payroll/import.xlsx`, which make the
  same files as the Shifts page's Export from the saved payroll (`admin/server/modules/payroll.js`
  `savedPayrollFile`). Nothing is kept in Joya.

**Tables in answers (2026-10-27).** When an answer has several rows of the same numbers (weeks, days, restaurants,
employees…), the writer puts them in a pipe table (`| a | b |` + `|---|---|`; rules in `runner/hq-analyst.js`). The chat
shows it as a table (`client/AskBox.js` → `AnswerBody`), and under every table a **Download Excel** link:
`GET /api/joya/ai/requests/:id/tables/:n.xlsx` (`src/services/answerExcel.js`, exceljs from the repo root; only the
asking user; numbers as numbers, the sheet right-to-left for Hebrew). One reader for both sides: `lib/answerTables.js`.

**Files to Drive (owner 2026-11-09).** The Excel link serves the table that is on the screen. When the user asks for a
FILE ("לאקסל", "ב-XL", "קובץ", "גיליון", "export"), for a whole list that is too big for the chat (more than ~150 rows:
"כל החשבוניות מתחילת השנה", "all the bank lines of the year") or for something to SHARE ("תשתף עם רואה החשבון", "a link
I can send"), the planner adds `"file": { "kind": "sheet", "title", "show", "columns"? }` to the plan (PLAN prompt →
"FILES"; `show` false = the user does not want the table in the chat; `columns` only when the user names the fields).
The hub (`ai.js` `compute`) then runs the same calculations in **export mode** (`params.export = true`: the finance lists
take every row the admin can give, `finance.js` `limitOf` / `EXPORT_MAX` 5000, instead of the chat's first rows), builds
one workbook from the results — every list of objects in them is a tab, nested objects flattened, a result with no
list becomes a key / value tab (`src/lib/sheetTabs.js` `tabsOf`, pure, tested) plus a last tab "Joya" with the
question and the calculations — and uploads it to the owner's Drive folder **with conversion to a Google Sheet**
(`src/services/sheets.js`, Drive API only, no Sheets API: the invoice agent's Google login, the accountant's account,
`INVOICE_DRIVE_CREDENTIALS` / `INVOICE_DRIVE_TOKEN`, scope drive.file; the folder id in `JOYA_SHEETS_FOLDER`, shared
with that account). The file stays with the request (`meta_json.file`: url, name, tabs, rows; `answer()` and the
client keep it), the chat shows **one link under the answer** (`AskBox.js` → `SheetFile`), and the writer gets `<file>`
(what is inside, how many rows) and writes 2–4 lines, no table when `show` is false, never a URL (WRITE prompt →
"FILE ANSWERS"); `<file_error>` (folder or login not set up: `FILE_UNAVAILABLE`; no rows: `NO_ROWS`) → one line and the
table as usual. `context.files.sheet` tells the planner whether files are possible. Works for any calculation in any
area. Eval `x-file-*`.

**Statement compare — השוואת כרטסת לקוח / ספק (owner 2026-11-10: "not a menu item, not a dialog — part of the chat").**
In the accounting chat (chain admin; the last suggestion of the area): the user attaches the statement a supplier or
a customer sent with the chat's paperclip or by dropping it (PDF with text, Excel .xlsx or CSV, up to 15 MB), may add
words ("מספק" / "מלקוח", the name in our books) and sends. In `ChatArea` every file is first read by the admin's
recognizer (`FileDrop.js` `useUploads().add`, the same code as the admin's Upload page); a file it knows (a bank
statement, the bank transaction status file, a Tabit report…) gets the import card, and a file it does NOT know that is a
PDF anywhere, or an Excel / CSV in the accounting chat, becomes the attachment of the NEXT question (a chip above the
field; with no text the default question is sent). `POST /api/joya/ai/ask-file`
(multipart, multer from the repo root) turns the file into TEXT (`src/services/attachments.js`: Excel → tab-separated
lines per sheet with exceljs; PDF → `pdftotext -layout` when installed, else `pdf-parse`; a scanned PDF is refused)
and creates a normal chat request with `meta_json.attachment` { name, kind, chars, cut, text } — the file itself is not
kept, and the client never gets the text. The runner's context carries `attachment`; the PLAN prompt ("STATEMENT
COMPARE") makes the planner read it and extract every row ({ date, reference, description, debit, credit }), the
perspective, the party, the period and the balances, and plan one calc `statement_compare` (`fin.statementCompare`):
it pulls our account card from the Finance API `/ledger` (the party by `q` or `account`, every line of the period) and
`shared/statementCompare.js` compares — both sides as the same two kinds of events (charge = an invoice, payment = money
or a credit note; the column that is the charge depends on the side), one-to-one matching by amount + document number,
then amount + date (45 days), then a one-off amount at any date — and returns ONLY the differences: `onlyTheirs`,
`onlyOurs`, `amountDiffers`, the counts, and the balance gap in one direction (the debt), with how much of it the
listed differences explain. The writer (WRITE "Statement compare") shows one line of counts, one of balances and up to
three tables; several accounts fit the name → it lists them and asks. Follow-up questions stay in the same chat.
Tests: `node --test scripts/test_statement_compare.js`; eval `st-*` (fixtures carry an `attachment`).

**The התאמת כרטסות page (owner 2026-12-02: "a dedicated interface like the bank recon: once I upload a supplier or customer
כרטסת and ask for a reconciliation, the answer opens the page or links to it; a filter tool and sections: on our side and
missing on theirs, the opposite, common").** A statement compare answer now OPENS the page `/accounting/statement-recon?request=
<question id>` by itself (a fresh answer, once — like the bank reconciliation report) and shows a button that reopens it;
the chat answer is three short lines (counts, the balance gap, the sums of the differences) and no tables unless the user
asks for the lines in the chat. The page (`client/pages/StatementRecon.js`) reads `GET /api/joya/finance/statement-recon?request=`
(`src/services/statementRecon.js`): nothing is computed again — the question's `calcs_json` already holds the whole
comparison, and since 2026-12-02 also the matched pairs (`shared/statementCompare.js` `matched`; the calc keeps them in
`pageOnly`, which `compute` strips from the model's copy, so the writer never lists them). The page: the party, the period
and the balance line (theirs vs ours, difference, explained, unexplained), a search box (reference, details, amount, cheque
number), a kind filter and a day-window filter in the table heads (`client/HeadFilter.js`), and four sections, each with its
count and sums and a show / hide button: בספרים שלנו ולא בכרטסת (onlyOurs), בכרטסת ולא בספרים (onlyTheirs, with the bank
cheque hint and its 📷), אותו מסמך סכום שונה (amountDiffers), משותף (matched; empty for comparisons made before 2026-12-02).
Without `?request=` the page lists the last comparisons asked in the chat. Chain admin only. Pure helpers `lib/statementRecon.js`,
tests `test/test_statement_recon.mjs`.

**Priority cheques (owner 2026-11-11: "all the cheques created in Priority — use it when you need more info about cheques
and you don't have it in our books or the bank details; a constant file, our history; e.g. bank reconciliations").**
Pasta Lina wrote its cheques in Priority before Hashavshevet (April 2025 – March 2026). The owner's export became the
constant file `shared/priority_cheques.json` (`scripts/priority_cheques_import.js` from `scripts/data/priority-cheque.xlsx`;
2,678 cheques, one record per payment with the invoices it paid). Two uses: (1) every bank cheque line that Hashavshevet
does not know — the reconciliation report's section 1, `bank_open_items`, `bank_match_suggestions`, `bank_transactions` —
now gets its name from the file with `payeeSource: "priority"` ("שיק 10777 – מיט 2 איט (פריוריטי)"; the cheque still
has to be entered in Hashavshevet, the report counts them in a note apart from the missing ones;
`admin/server/modules/chequePayees.js`); (2) calc `priority_cheques` (Finance API `/cheques/priority`): "שיק 10777 של
מי?" plans `cheques` with `number` (Hashavshevet) AND `priority_cheques` with `cheque` (the history); "שיקים ישנים של
<ספק>", "בפריוריטי", a cheque the bank shows as "לא נמצא בחשבשבת" → `priority_cheques` alone (q, from–to on the date
on the cheque, amount). `net` is the amount on the cheque, `amount` is before withholding tax. Tests
`scripts/test_priority_cheques.js`, `scripts/test_cheque_payees.js`; eval `pc-*`.

**Cheque archive (owner 2026-11-16: "load the index.json from the cheques folder in the drive and use it to extract names
wherever needed to reduce the 'לא נמצא בחשבשבת' cases" — all use cases).** The owner's machine files the scanned front of every
cheque the bank paid in a Drive folder, per payee, with an `index.json`; where the books and Priority had no name, the payee was
read from the picture (336 of 1,358 on 2026-11-16, 17 unsure guesses). The admin reads that index with the invoice agent's login
(`admin/server/modules/chequeArchive.js`; Finance API `/cheques/archive`, `/cheques/image/:id`; `../finance_api_readme.md`). In
Joya: (1) every bank cheque row (`bank_transactions`, `bank_open_items`, `bank_match_suggestions`, the report's section 1) may
carry `payeeSource` `image` — written "שיק 11106 – ציונוב מעיין (מהצ'ק)", the cheque is still not in the books — or `image_guess`
("? (מהצ'ק, לא ודאי)", confirm against the picture), and `image` / `hasImage` when the scan exists; the report page shows 📷 next to
the name and serves the picture through `/api/joya/finance/cheque-image/:id` (no Drive sharing needed). (2) Calc
`cheque_archive`: "אילו שיקים עוד לא נרשמו בחשבשבת", "רשימת העבודה של מנהלת החשבונות" → `books: "missing"` (name, amount, bank
day, picture, the account with that name); "שיקים בלי שם ודאי" → `named: false`; "יש תמונה של שיק N" → `number`; a cheque by its
number now plans `cheques` + `priority_cheques` + `cheque_archive`. (3) The cheques file and `cheques` (`/cheques/all`) include the
scanned cheques that are in neither Hashavshevet nor Priority (`source` `archive`, the bank day as the date). (4) `statement_compare`:
a payment in THEIR statement that our books lack gets `archiveCheque` when a scanned cheque has that amount near that date — the
writer says the payment happened and the cheque is not entered yet. Eval `ca-*`; tests in the repo root (`scripts/test_cheque_archive.js`).

**The bank lines page — תנועות בנק** (2026-11-28, owner: "a small 📷 icon in the details column, as on the bank reconciliation page;
a bank page with the ability to filter by name (details), type of action and an extended date filter; a total to the in and out
columns when filtered"): menu item "תנועות בנק" → `/bank/lines` (`client/pages/BankLines.js`, chain admin). `GET /api/joya/bank/lines?
company=&from=&to=&q=&action=&side=` (`src/services/bank.js` `bankLines`) reads every stored bank row of the window from the admin
(`/bank/transactions/stored`), counts the action types over the window (`lib/bankLines.js` `actionFacets` — the picker shows every
type with its count even while one is chosen), narrows by `q` (every word, in the action / details / payee / purpose / reference),
`action` (the type = the bank's action without its value-date suffix, `actionKey`) and `side` (in | out), and returns `totals` (count, moneyIn, moneyOut, net of the narrowed rows), `windowTotals`
and at most 3,000 rows (newest first). The page (since the owner's same-day correction "the filter in the table head like we did on bank recon; remove the current
filter"): the filters are in the column headers — `client/HeadFilter.js`: a ▼ in the header opens a panel like the report's (a search
box, "(בחר הכל)", the column's values with counts as checkboxes, אישור / נקה סינון / ביטול; the panel is fixed-positioned so the table
box does not cut it); the date header = preset windows (this month, last month, 3 months, this year, last year, all) and two date
pickers (the window is read again from the server); the action type and the name (`lib/bankLines.js` `actionKey` = the bank's
action without its value-date suffix, `nameKey` = the payee, else the details text) are filtered in the browser over the window's
rows (`filterLines` with sets, `actionFacets` / `nameFacets` counted over the window); on a phone (card list) the three filters sit
above the cards. A summary line (window, rows, זכות, חובה, net, "מסונן", "נקה סינון"); the table (`ui.js` DataTable) with the 📷 in the
details column (`ChequeThumb` icon mode — the picture in a dialog with copy / share) and
the payee under the details ("לטובת: …" / "מאת: …"); a foot row "סה״כ" / "סה״כ מסונן" with the זכות and חובה sums and the net. The window
and the picks live in the URL (`actions`, `names`, joined by "|"). Tests `test/test_bank_lines.mjs`.

**The picture on a cheque line of the שקלפ page** (2026-11-28, same wish; since the same day a small 📷 icon next to the payee, like the recon page): a paid cheque of the month that has a scan shows a small
thumbnail in the day's card (`client/ChequeCards.js` `ChequeThumb`; the day rows of `chequesByDay` carry `imageId` and `bankDate`);
tap = the full picture in a dialog with copy / share. The bank reconciliation page keeps its 📷.

**The pictures as cards in the chat (owner 2026-11-23: "if I asked for cheque images, display them on a card list with the
options to copy and share").** Under an answer, `client/ChequeCards.js` shows the scanned cheques of the answer as a card
list: the picture (tap = full size in a dialog), the cheque number, the payee (an unsure reading in yellow with "(לא ודאי)"),
the amount, the bank day and "לא בחשבשבת" when the books do not know it; 12 cards first, "הצג עוד" for the rest. Buttons on
every card: **העתק** = the picture to the clipboard (as PNG; a browser that cannot copy pictures copies the caption and the
link instead and says so), **שתף** = the phone's share sheet with the picture file (a browser without one downloads the
file); the full-size dialog also has הורדה and פתח בחלון חדש. Which pictures: `lib/chequeCards.js` `chequeCards(calcs,
question)` — every row of the answer's calcs that carries `imageId` (the cheque archive rows, the bank rows of
`bank_transactions` / `bank_open_items` / the report's sections, the cheques file rows, `statement_compare`'s `archiveCheque`),
each picture once, the archive's rows first — since 2026-11-28 (owner: "when displaying bank pages — add the cheque image when
applicable") shown under EVERY answer that has pictures: a bank list, the report's cheque rows, the future cheques of the month
already paid, not only calc `cheque_archive` or a question with picture words (`PICTURE_WORDS` stays exported: תמונה, צילום, סרוק,
picture, image, photo, scan); a plain bank question keeps its pictures behind the report page's 📷. The picture streams
through `/api/joya/finance/cheque-image/:id` (chain admin), so copy and share need no Drive access. The writer says once
"התמונות מוצגות למטה" and never writes a link (WRITE rules for the bank cheques and `cheque_archive`; PLAN rule "The scanned
cheques": "תמונות השיקים של X" → `cheque_archive` with `q`). Tests `test/test_cheque_cards.mjs`; eval `ca-pictures-*`.

**Fixed files in Drive (owner 2026-11-11: "merge into one table the Priority and Hashavshevet cheques, create an Excel on
the Drive and provide the link — a fixed file that is updated all the time"; then: "no schedule and no service for that,
upon demand: if I ask to see future cheques, Joya updates the file and provides the link").** `src/services/fixedSheets.js`:
a Google Sheet per key in the owner's Drive folder that keeps its id and link; Joya rewrites it in place ON DEMAND
(`upsertFixedSheet` in `sheets.js`: the file is found by `appProperties.joyaFixed = key`, which scope drive.file can
read because the app made it, then `files.update` with the new workbook; no timer, no service). The link and the last
refresh live in `joya_settings` → `fixedSheets`. Key `cheques` = "שיקים לפרעון · Joya" — ONLY the cheques of the
window the user asked for (owner: "display according to the user request, 3 months by default, only" — not the
history): `chequesWindow` = the request's from/to, else `futureChequesRange(today)` (since 2026-11-12 from the START of
the current month); the data comes from `futureChequesData` in `finance.js` (the same report as the chat: Finance API
`/cheques/all` for the window — every state, the month's paid cheques too — plus `/bank/balances` and Joya's planned
payments), per finance company, laid out by `chequeTabs` (owner: "a sheet per month, grouped by day, and a month total";
2026-11-12: "add the bank account balance… in 2 colours, green (old) and red (future)"): a first tab "סיכום" (one line per
month: cheques, amount, of which Priority, planned payments, the balance at the month's end, and a total line), then one
tab per month — the cheques of each due date (and a planned payment as a row "העברה"), a bold sum row after each day
whose column **יתרה** holds the bank balance at the end of that day — the row's font is GREEN when it is the real closing
balance (up to the last bank day) and RED when it is the expected one (`_tone` actual / expected, `sheets.js` `writeTab`)
— a bank day without cheques as a sum row alone, and a shaded month-total row at the end (a window longer than two
years gets one tab per year beyond that). Hebrew columns (`CHEQUE_COLUMNS`, `chequeRowHe`); the last tab "Joya" says the
window, the last real balance, the expected end and lowest balance, the colours and the counts. The default window on
2026-11-12: 321 cheques (Nov 1 – Feb 28), 5 tabs (סיכום, 2026-11 … 2027-02), 389 lines. Two ways to it: calc `cheques_file` (chain admin; "קובץ השיקים",
"תעדכן את קובץ השיקים"; `from`/`to` optional) rebuilds the file and returns the record; and every `cheques` question
with state `future` ("שיקים עתידיים", "שקלפ") rebuilds it too with the SAME window as the answer (`refreshForAnswer`) and
adds `file` to its result. Either way the chat shows the
button "פתח את הקובץ הקבוע בדרייב" under the answer (`SheetFile`, `meta.file.fixed`); the writer never writes the URL. A
failed rebuild keeps the last good link and says so. Suggestion `joya.area.accounting.s19`. Made 2026-11-11 from the
owner's machine (4,343 rows, same file on refresh); eval `x-cheques-file*`, `f-shaklap`.

**Future cheques by day, with the bank balance (owner 2026-11-11: "when I ask to see future cheques, put them in a
table grouped by day and sum each day"; "שקלפ without dates = from now 3 months, till the end of the third month";
2026-11-12: "always from the start of the current month, not from today; add the bank account balance — until today
from the bank sheet or from Hashavshevet, the balance at the end of each day, and the future / expected balance while
deducting the cheque or payment; in 2 colours, green (old) and red (future)").** שקלפ = שיקים לפרעון = the future
cheques (PLAN routing word → `cheques` state `future`, and NO from/to when the user says no period). With state `future`
the calc runs `futureChequesData` (`finance.js`, shared with the fixed Drive file): the merged table (Finance API
`/cheques/all`: Hashavshevet's cheques module AND the Priority history — the post-dated Priority cheques, rent for
example, count too; `source` per row) for the window from–to in EVERY state (the window starts in the past, so the
month's paid cheques are in it, `paid` per cheque), and without dates the window is `futureChequesRange(today)`: the
first day of this month → the last day of the month three months ahead (2026-11-12 → 2026-11-01 – 2027-02-28;
`params.defaultRange: true`, the writer says it). The bank balance per day comes from Finance API `/bank/balances` (the
uploaded bank file, else Hashavshevet's bank lines — `bankBalances`; read from the start of the month to today) and the
planned transfers from Joya's Payments (`payments.plannedByDay`, PLANNED rows). `chequesByDay(rows, { balances, payments,
today })` makes one entry per day — cheque days, payment days and bank days — soonest first, each with the cheques
(`paid`, `source`), the planned payments, the day's count and sum, and `balance = { amount, kind }`: `actual` = the
bank's closing balance of that day (carried over a day without bank lines) up to the last bank day, `expected` after it
= the running balance minus the day's unpaid cheques and planned payments (income and other movements are not in it;
cheques dated up to the last bank day that the bank has not paid are not deducted — `balance.notPaidBefore`). When the
user asks for a period after the last bank day ("שקלפ בדצמבר"), the cheques between them are read too, so December
starts from the right running balance. `balance` (the summary) = `lastActual` (date, amount, source, `provisional` when
the bank file was uploaded that same day), `expectedEnd`, `lowest`; `totals` = window / paid / due / future;
`allFuture.amount` = every future cheque, any date. The WRITE rule "FUTURE CHEQUES" shows the window and the last real
balance, one table תאריך | מוטב | מס' שיק | סכום | יתרה ("(פריוריטי)" / "(נפרע)" after the payee, a planned payment as
"העברה") with a bold sum row after each day whose יתרה cell starts with **🟢** (actual) or **🔴** (expected) — the chat
colours such a cell green / red (`cellTone` in `lib/answerTables.js`, `AskBox.js`; the Excel download gets the font
colour, `answerExcel.js`) — then the totals, the expected end and lowest balance, and the all-dates total. A question
about one payee / number / account keeps the plain list (no balance). Eval `f-shaklap`, `f-cheques`.

**The שקלפ page (owner 2026-11-22: "a convenient UX for the שקלפ: a page that lists forward the daily cheques or expenses like
known bank payments (הוראות קבע) by date; when the date is clicked open a card with the cheques and orders for that day — cheque
number, beneficiary and sum; move forward (next month) and backward (start of this month and month by month)").** Main-menu item
"שיקים לפרעון" → `/cheques` (`client/pages/Cheques.js`, chain admin): one month of one company (`?company=&month=YYYY-MM`; the
current month by default; buttons ‹ previous month / this month / next month ›; a company picker when the admin has several). A row
per day that has something to pay — the date and weekday (today marked, past days dimmer), the day's cheques (count · sum), its
standing orders, its planned payments and the bank balance (🟢 real / 🔴 expected, the same numbers as the chat) — and a click opens
the day's card: the cheques (number, payee, sum, "נפרע" / "פריוריטי"), the standing orders (payee, sum, נפרע / צפוי / לא נראה בבנק)
and Joya's planned payments, with the day's total. Under the list: the balance legend, how the standing orders are learned, and the
list of known standing orders. The chat's future-cheques answer gets a button "📅 דף שיקים לפרעון" to the page of that company and
month (`AskBox.js` `ChequesPage`; WRITE rule). Data: `GET /api/joya/cheques/month` → `chequesMonth` in `src/services/finance.js` =
`futureChequesData` with `bankPayments: true`, so the cheques, the balance per day and the planned payments are the ones of the chat
and the Drive file, plus the **known bank payments** (`src/services/standingOrders.js`): nothing is typed in — a money-out line of
the admin's stored bank file with action code 515 (a standing order; the payee is the action text) or 469 ("הוראת-קבע") that came in
at least two of the four months before the window is expected again on the same day of the month (the middle one of its past days,
clamped to the month's length) with its last month's total; days the bank file already covers show the real lines (`paid`); an
expected line whose day passed with no bank line stays in the list as `late` and is not deducted. The expected balance deducts the
expected standing orders too (only on the page — the chat and the Drive file do not count them yet). Card debits (491 ישראכרט) are
irregular and are not predicted. Tests: `test/test_standing_orders.mjs` (in `npm test`). Needs an hq client build on deploy.

**The page or the chat — two links first (owner 2026-11-28: "when the nature of the request is שקלפ or bank moves, show it in the
designated page by providing the link, and another link 'show it here in the chat'; the immediate answer is the two links").** A
question that asks for the שקלפ (שקלפ / שקל"פ, שיקים לפרעון, צ'קים לפירעון, future cheques, cheques due…) or for the bank moves
(תנועות בנק / בחשבון, דף בנק, bank transactions / moves / statement…) is answered AT ONCE, with no AI call: the server
(`src/services/ai.js` `ask`, the words in `lib/pageChoice.js`) marks the request answered with `meta.choice = { kind, path }`, and
the chat shows "איפה להציג?" with two buttons — "📅 בדף שיקים לפרעון" (→ `/cheques`, with the company of the picker and the month
the question names: "דצמבר", "next month", "החודש שעבר") or "🏦 בדף תנועות בנק" (→ `/bank/lines`, with the company and the month
as from / to) — and "💬 כאן בצ׳אט", which sends the same question again with `inChat: true`: that one goes to the planner and is
answered like any other (the old jump to the שקלפ page after the answer is gone; the bank reconciliation report still opens its
page). Not offered: to the accountant (the pages are the chain admin's), with a file attached, for a reconciliation request, or
when the question itself says "כאן" / "בצ'אט" / "here". The two-links row is not part of the planner's chat history. ↻ on it
answers the question the normal way too. Tests `test/test_page_choice.mjs`. Needs an hq client build on deploy.

**Calculate when it is needed (owner, 2026-11-08, the first hard rule of both prompts).** The model separates DATA
(sales, hours, balances, bank lines — only from the system's calculations or the user's words, never guessed) from
ARITHMETIC on that data (a sum, a difference, a split into N payments, a share, an average, a per-unit value, a VAT
amount), which it must do itself whenever the question needs it, never answering "I don't calculate numbers myself".
It shows the inputs in brackets — "4,000 ₪ (= 20,000 ÷ 5)", "12.5% (= 2,500 ÷ 20,000)" — and `runner/verify.js`
evaluates the bracket: every input must be a known number (or a small count up to 12) and the result must be right;
then the result counts as verified. The planner fills the fields of an op the same way ("20 אלף ב-5 תשלומים" → a
series of 5 payments of 4,000, `repeat.count`).

**Table totals (owner, 2026-11-03, a lasting rule).** "When a table has a total and the system did not give it —
calculate it, don't invent it; missing numbers in the table are zero." The writer ends a table whose numbers add up
with one total row ("סה"כ" / "Total", the last row; "—" under dates, times, %, averages, rates, balances). The runner
then recalculates that row from the rows above it (`lib/answerTables.js` `fillTotals`, called in `runner/runner.js`
before the number check) and writes 0 in empty cells of number columns; the calculated totals count as verified.

**Money in whole shekels (owner 2026-11-04).** Money is shown without agorot, cut down (13,878.4 → 13,878):
`floorMoney` (`lib/answerTables.js`) changes numbers next to ₪ / ש"ח and cells of money columns (header with ₪ or a
money word: הכנסות, טיפים, עלות…). Percentages, hours and counts keep their decimals. It runs in the runner before
`fillTotals`, and again when the chat shows an answer and in the Excel download, so older answers look the same.
Number cells align like the text (right in Hebrew).

**Payments (2026-11-07).** The planned bank transfers are added, moved and cancelled in the chat (planner field
`payments`, proposal `PAYMENT_OPS`, saved on Apply) and listed with `payments_due`; see "Payments" in the data map.

**Team rules (2026-11-01).** The chain admin teaches the AI team in the chat: "מעכשיו …", "כלל חדש: …", "from now
on …" → the planner returns `rule: { op: add | edit | remove, text, area, id? }`, the hub checks it (`ai.js`
`checkRule`: chain admin only, at most 60 rules of 600 characters) and shows it as a proposal (`TEAM_RULE`); it is
saved only on **Apply** (`joya_settings` 'teamRules' = `[{ id, text, area, by, at }]`, audit `TEAM_RULE_CHANGED`).
`area` = one of `AREAS` (the area the rule was given in, by default) or null = all areas. Every later request gets the
rules of its area (`context.teamRules`; a page chat with no area gets all of them); the runner puts them in a
`<team_rules>` block of the PLAN and WRITE prompts, apart from `<context>` (which stays data only), and stores their
ids in `meta.teamRules`. A rule never overrides the hard rules (no computed numbers, no saved changes, nothing sent).
"Show the rules" → calc `team_rules`. Eval: fixtures `r-*`.

### The AI team (2026-12-03)

The analyst became a team: **מנכ"ל** (GM), **מנהל/ת חשבונות** (bookkeeper), **רו"ח** (CPA), **חשב/ת שכר** (payroll accountant) and
**עו"ד** (lawyer — criminal, business or tax). The team is invisible: the words of the question choose the member, in whatever chat
it was asked (`lib/teamRouter.js`; "רו"ח, …" or "עו"ד, …" at the start addresses a member directly), and the answer carries a badge
"ענה: …". Each member plans and writes with its own, smaller prompt and sees only its own calculations (`runner/team/`,
`lib/calcGroups.js`); the GM has everything and answers cross-area and unclear questions — the new menu item **מנכ"ל** (chain admin)
is its chat. The CPA, the payroll accountant and the lawyer add a professional assessment when the question asks for one ("האם
מגיע…", "מה הסיכון…", "מה זה…"): an explanation on Sonnet, an assessment of our own case on Opus, from a knowledge file of Israeli
rules (`runner/team/knowledge/*.md` — drafts the firm's CPA and lawyer must check) and the computed data; every assessment ends
with the member's fixed line that it is not a substitute for the human professional. The CPA and the lawyer answer the chain admin
only; the payroll accountant anyone with payroll access; a member the user may not ask falls back to the GM. The System page shows
the team's usage (questions, cost, seconds per member and per model step). Details: `runner/README.md` → "The AI team".

**The team describes itself** (2026-12-04, owner: "I want the AI team to be transparent — if I'm asking to map the team it should
answer, and even use graphics to describe how it works"): a question about the team ("מי בצוות ה-AI ואיך הוא עובד", "מפת הצוות",
"מי אתה", "map the team", "who answers") is answered at once by the server, with no model: `hq/lib/teamMap.js` (pure) holds the
public facts of every member (`MEMBERS` — the roster spreads them, so there is one source), `isTeamQuestion` (the restaurant's own
team — shifts, hours, kitchen — is not it) and `teamMapAnswer(lang, access)` = the text with the members' table, the user's own
members, the four steps and the models; `meta.teamMap` makes the chat draw the team (`client/TeamMap.js`, one SVG that scales to
the chat's width: question → routing → the five members in their teams → data step → assessment step → answer; blue frame = gives an
assessment); the badge says "מפת הצוות — תשובה קבועה, בלי מודל". Every member's prompt now opens with its role, and the shared
prompt tells a member to say who it is when asked and to point to the map question. The GM chat has the suggestion "מי בצוות
ה-AI ואיך הוא עובד?". Such rows are left out of the chat history the model reads and of the team-usage card. Test
`test/test_team_map.mjs`.

**The analytics team** (2026-12-04, owner: "an analytics team that can address performance questions about finance, manpower,
inventory and procurement; familiar with the Beecomm API, the shifts, the bank; can talk with the accountant team"): **אנליסט/ית**
(analyst, every user). Sales, performance, stock and purchasing questions go to the analyst now (the GM keeps the cross-area
questions and the GM chat), also when a books or bank word stands next to them — except the bookkeeper's own things (cheques,
reconciliation, statements, invoices, bank lines), which stay the bookkeeper's. The analyst knows the sources (Beecomm = sales and
payment methods, Tabit = hours and labor cost, the bank file, the books, the order lists) and the KPIs (labor cost %, sales per
labor hour, food cost %, prime cost, average check, register vs books) and answers with one finding line, a KPI table, a few
bullets and a sources line with the dates each source reaches. Of the books it sees seven analysis calculations (P&L, branch
costs, register vs books, spending, cash position, supplier invoices, books freshness). **Talking to the accountants**: an
analysis question that asks for a judgement about the books or tax ("האם כדאי להעלות מחירים לפי הרווח והפסד?") gets the analyst's
data and the CPA's assessment on it — the badge says "בהתייעצות עם רו"ח". Its own assessments (what explains the numbers, what to
look at) use `runner/team/knowledge/analyst.md` — KPI definitions and sector reference ranges, a draft marked לבדיקה.

**The CEO flow** (2026-12-05, owner): every request now goes to the **CEO** first. The CEO reads it against the chat history (a
follow-up takes its subject, period and places from the earlier question), asks ONE clarifying question when something essential is
missing ("תשלם לו 5,000" → "למי לשלם?"; the reply in the chat continues the work, never two clarifications in a row), and otherwise
gives each relevant member a task (usually one member; at most four). The tasks run in parallel, each under a minute: the member
plans, the system computes, an expert adds its assessment when asked. With several tasks the CEO merges — drops duplicates, may order
one more round — and hands everything to the **Writer**, a new agent that writes one clear answer (every number from the results,
assessments under their titles, one line on anything that failed). The badge says the member, or "מנכ"ל עם …" when several worked;
hovering it shows every step (CEO, plan per member, assessment, merge, write) with its model and cost. Details `runner/README.md`.

**One chat** (2026-12-05, owner): the sections are gone — the main menu has one item, **צ׳אט** (`/chat`, every user), and the Tools
submenu. Every question goes there; the CEO decides who handles it. On every other page a floating round chat button (bottom corner)
leads back to the chat. The old area links redirect to the chat. The history of the old area chats was deleted on production the same
day (a JSON export of the rows is kept on the server).

**The super admin** (2026-12-05, owner): an admin marked `"superAdmin": true` in the admin's users file. Only the super admin can
instruct the CEO to change how the HQ behaves — a lasting team rule ("מעכשיו …"), a default, the way answers are written. Another admin
who tries gets one line that only the super admin can change the team's behaviour; the rest of their question is answered as usual.

**The payslip sheet — גיליון התלושים** (2026-12-05, owner; its name in the chat and the button since the same day, not "קובץ התלושים"): "גיליון התלושים של נובמבר" no longer gives the last saved file. Joya asks the admin to run
the Shifts page's process for that month without saving: the month is read again from Tabit Shift, the shifts are extracted, every
employee's payslip lines are built, and the answer brings the totals, the shift issues (a clock entry or exit missing — employee,
date, role, entry, exit), the hour-cap warnings, the employees that cannot be exported (no payroll number, no wage, contractor) and
the new ones. The payslip Excel (the page's own format) and the Micpal file are put in the owner's Drive folder — the same file is
replaced on the next request, so its link stays — and the chat shows the links under the answer. The problems are reported, they
never stop the file. Values typed by hand on the page (advances, השלמה אמיתית) are not in this build; the page is still where a
payroll is checked and saved. There is no "saved file" option in the chat any more.

**The request map** (2026-12-05, owner): the super admin can ask "מפת הבקשות" and get at once, with no model, the list of request
types the system knows — 57 types in 10 groups, each with an example, the team member, what the system does and what you get, and
how many times it was asked so far. It was compressed from every question asked up to that day and from the system's own test
questions, and it grows with every new capability (`hq/lib/requestMap.js`). Other users asking "what can you do" get the team map.

**The legal writer** (עו"ד מנסח/ת, 2026-12-05, owner: "a legal writer — a lawyer whose role is to prepare legal documents (Word /
PDF), responses to a legal situation that can go to lawyers or to court; the best model; and I want to switch to work directly with
the writer to discuss and optimize the document"). A request to WRITE a legal document — "תנסח תגובה לבית המשפט בתיק … לעיכוב
ההליכים", "תכין בקשה לדחיית הדיון", "תכתוב מכתב התראה", "draft a reply" — goes to this member of the legal team (chain admin only). It
reads the case from the archive (the story, the papers, the paper it answers), writes the document on Opus in the court's form
(numbered paragraphs, the parties, the law and section for every rule, a placeholder "[להשלים: …]" for every fact nobody gave) and
saves it as a **Google Doc in the owner's Drive folder**. Under the answer: the writer's short reply (what the document does, what the
lawyer must fill in), the links — Google Docs, Word, PDF — and the button **"לעבוד עם המנסח/ת על המסמך"**. From that click the chat
works directly with the writer (a bar above the field says so; "סיום העבודה על המסמך" ends it): every message goes to the writer with
the Doc's CURRENT text (edits made by hand in Google Docs included) and no CEO in between — a question is answered, a change is
written into the same Doc (same link, version + 1). Every draft ends with the line that a lawyer checks it before it is filed or sent.
A document takes 1–4 minutes (the one task that may run longer than a minute).

### Legal (משפטי) — the owners' court cases

Main-menu area for the chain admin (owner 2026-11-18). The data is the legal archive in Google Drive — court papers from
נט המשפט, with a story of every case and a description of every key paper written by AI on the owner's machine — read
through the admin's Legal API (`../legal_api_readme.md`). Joya keeps nothing and the user needs no Drive access.

- **Page** `/legal` = the area's chat (AREA 7 `LEGAL`); `/legal/manage` (`client/pages/Legal.js`, under Tools), two tabs:
  **תיקים** = the case list (search by a name in Hebrew or Latin letters, a case number or words; open / closed; whose
  archive); **לוח זמנים** (2026-12-13) = the timetable — the hearings (the court's own calendar merged with the dates the
  decisions, protocols and summons set) and the tasks the decisions set (deadlines, follow-up dates), by day, the next month /
  3 months / all, overdue tasks first, a tick box marks a task done (Joya keeps only that mark — `joya_settings`
  "legalTasks"); "⚠ לבדוק" when a paper and the court's calendar disagree. `/legal/:number` = one case: the story, the
  verdict, the last decision, its timetable (hearings, tasks, checks) and every paper, each with Open and Download.
- **Routes** (`src/routes.js`, chain admin): `/api/joya/legal/people`, `/cases`, `/cases/:number`, `/hearings`, `/calendar`
  (`?from&to&person&cancelled&done`), `POST /tasks/:key` (`{ status: done | open | dismissed, note }`), `/files/:driveId[?download=1]`
  (the PDF, proxied from the admin).
- **Calcs** (`src/services/legal.js`, chain admin only — `LEGAL_CALCS`):

| Calc | For | Params |
|---|---|---|
| `legal_case` | "מה הסיפור עם בלודמן", "what was the verdict", "the last decision", "when is the next hearing in the X case" | `q` (a name, any spelling; `a\|b` for several) or `number`; `papers: "all"` |
| `legal_cases` | "which cases are open", "the labour cases", "the cases against X" | `q`, `status`, `person`, `from`, `to` |
| `legal_hearings` | "the next hearings", "what do we have in court this month" (the court's calendar + the dates the papers set, with the paper) | `from`, `to`, `person`, `cancelled` |
| `legal_tasks` | "what do we have to do", "מה המשימות הפתוחות", "what must be filed this month", "did we miss anything" (the deadlines and follow-up dates the decisions set, who must act, the paper, done marks) | `from`, `to`, `person`, `done` |
| `legal_documents` | "all the verdicts", "the decisions of last month" | `q`, `number`, `type`, `key`, `from`, `to` |
| `legal_document` | "what exactly does the verdict say about …" (the paper's full text) | `documentId`, or `number` + `which` (`verdict`, `last_decision`, `claim`, `defence`) |

- **Rules of the answer** (WRITE "Legal"): answer the question first; only what the results say — no legal opinion, no
  forecast; one closing line that the summary was written from the papers; no links in the text — the buttons under the
  answer (`LegalFiles` in `AskBox.js`) open the case page and the verdict / last decision PDF.
- **Limits to know**: a hearing date is sure only when it comes from the court's list of sittings (kept for the cases
  read from the new court site); for the other open cases the answer shows the future dates the last decisions mention
  (a hearing or a deadline). A closed case of Itzik holds only its opening paper and verdict, so its story is partial.
- Eval fixtures `l-*` (context kind `LEGAL`); access test in `test/test_joya_lib.mjs`.

## Other functions

**System status — data freshness** (`/system`, main-menu item "סטטוס מערכת" below the menu's separator, above "הגדרות", chain admin; owner 2026-11-18, renamed and moved 2026-12-04): one page that says, for every data
source, up to which date the data reaches, when it was last loaded, how many rows, and a state (מעודכן / מאחר / ישן), with notes
that compare the sources ("the bank page in Hashavshevet ends on 05/11 while the uploaded bank file reaches 16/11"). The admin
computes it (`GET /local-api/v1/system/freshness`, `admin/server/modules/dataFreshness.js`); Joya shows it (`pages/System.js`,
`/api/joya/system/freshness`). Nothing is stored.

**App update** (owner 2026-11-18): every build gets an id (`vite.config.js`: git short sha + build minute, in the bundle as
`__JOYA_BUILD__` and in `prod/version.json`); the server answers `GET /api/version` with the file (no cache). The app checks
every hour, and when the tab comes back after an hour away, whether the server's build differs from its own (`client/version.js`)
and then shows a dialog "יש גרסה חדשה של Joya" with "טען מחדש עכשיו" / "אחר כך" (`client/UpdateDialog.js`, in the shell). The
System page has an "עדכן אפליקציה" button that checks now and reloads at once when there is a new build, else says the app is
up to date. The service worker keeps no cache, so a reload is enough.

**Bank update from the bank site** (owner 2026-11-22: "update the bank data in the system the same way we have with the legal: click
the button, it opens the login to the Poalim bank, downloads the missing bank data of the Allegro account and the Pasta Lina account
and pushes it to the database — the transactions, the transfers, and the new cheque images"): a card "עדכון מהבנק – בנק הפועלים" on the
System page (`client/BankUpdate.js`), shown only in a Chrome that has the Joya browser extension (`../joya-extension/`, the same one
that updates the legal archive; `data-joya-ext` on the page). The button asks the admin for the plan (`GET /api/joya/bank/sync/plan`:
per configured account the last stored bank day), opens a run (`POST /api/joya/bank/sync/start`) and hands it to the extension, which
opens the Poalim business site in a normal tab; **the user logs in by himself**. The extension then reads the site's own JSON — the
moves of each account from 7 days before the last stored day to today, in 10-day parts — and sends them through the open Joya page
to `POST /api/joya/bank/sync/:id/transactions`; Joya passes them to the admin's `POST /local-api/v1/bank/sync/transactions`
(`src/services/bankSync.js`: a thin pass-through with the user's admin rights in the `X-Joya-*` headers, plus `runs.json` under
`JOYA_BANK_SYNC_DIR` for the card). The admin stores only what is new, in the same row shape as the Excel upload, so the two ways never
store a move twice. Then, per account, `GET /api/joya/bank/sync/:id/cheques` = the paid cheques whose picture the Drive cheque archive
lacks (the admin decides, the rows just stored count), the extension fetches each front picture from the site and
`POST /api/joya/bank/sync/:id/cheque-image` files it in Drive through the admin (payee from the books / Priority, else `_unknown`).
A cheque the bank itself has no picture of (2026-11-28, owner: "these cheques are empty on the bank site as well — use a placeholder
and don't retry") goes to `POST /api/joya/bank/sync/:id/cheque-no-image` → the admin's placeholder row in the archive index; the next
runs skip it, and the card's "done" line and the account line say "N צ׳קים בלי תמונה בבנק" for the run that found them (`imagesEmpty`).
`finish` / `cancel` close the run; the card shows the last runs per account (new rows, pictures, errors) and the Upload history gets a
row "bank-site <account> <from>..<to>". Not yet: the transaction status file (the transfers' payees) — still uploaded on the Upload page;
the payee read from the cheque picture is still a separate step. Admin side: `../local_api_readme.md` → "Bank update from the bank site".
Tests: `test/test_bank_extension.mjs` (the extension's pure helpers), admin `scripts/test_bank_sync.js`.

**Layout: the full width, no sideways scroll** (2026-11-28, owner: "use the full window width with small margin; avoid the
horizontal scroll bar across the system; in a table hide columns or move to a card list"): the shell (`ui.js` Page), the banner and
the chat (`ChatArea.js`) have no `maxWidth` any more — a 0.9rem margin only. `ui.js` `DataTable({ head, rows, foot, dir })` is the
one table component: the cells wrap (numbers and `num` cells never), and when the table is still wider than its box (many columns,
a phone) the same rows show as a card list — the first cell is the card's title, the other cells are "label: value" lines — and it
goes back to a table when the box is wide enough (a ResizeObserver). Used by the chat's answer tables (`AskBox.js`, the Excel link
stays) and the System page. The bank reconciliation report (the admin's HTML in a frame) lets its headers and text cells wrap too.

**Beecomm through the browser** (2026-11-28, owner: "support the update Beecomm through the Joya extension" — Beecomm's gateway refuses
the server's address since about 25/11): the Beecomm card gets a second button, "עדכן דרך הדפדפן", in a Chrome with the extension
(1.1+). The extension asks Joya for the plan (`POST /api/joya/beecomm/sync/ext/plan` → the admin's loader in plan mode: the exact
Beecomm requests of the missing days + a one-hour token minted on the server), POSTs each request to Beecomm from the browser, hands
every answer to `…/ext/:id/answer`, and `…/ext/:id/finish` makes the admin load them with the same loader (replay mode; the run
shows "דרך הדפדפן"). `src/services/beecommSync.js` is a pass-through; the progress comes as window messages with job `beecomm`
(`client/BeecommUpdate.js`). The server's own button stays (grey while `BEECOMM_SYNC=off`). Admin side: `../local_api_readme.md` →
"Beecomm update on demand" → "Through the Joya extension". Tests: `test/test_bank_extension.mjs` (the Beecomm job in the sandbox), admin
`scripts/test_beecomm_sync.js`.

**Beecomm update on demand** (owner 2026-11-22: "add the update button to the Beecomm as well — to initiate the update process on the
server"): a card "עדכון מביקום (מכירות)" on the System page (`client/BeecommUpdate.js`). The button starts, on the server, the admin's
nightly Beecomm loader (the back office → orders, Z reports, daily payments and items, from the last loaded day up to yesterday):
`POST /api/joya/beecomm/sync/start` → `src/services/beecommSync.js` → the admin's `POST /local-api/v1/beecomm/sync/start` with the
user's admin rights in the `X-Joya-*` headers. Nothing runs in the browser and Joya keeps nothing: the admin runs the loader as a child
process (one at a time, shared with its 06:00 cron job) and remembers the last runs; the card polls `GET /api/joya/beecomm/sync/state`
every 4 s while a run goes on, shows the last loaded business day, the days a run loaded (or "nothing to load"), its seconds and the
failed runs' reason, and reloads the freshness table when a run ends. When a run loaded new days, the 5-minute source cache is dropped.
The button is disabled when the server has no Beecomm login settings (`BCOM_BO_API_KEY` / `BCOM_BO_REFRESH_TOKEN` in the admin `.env`;
the production server got them on 2026-11-22 — before that the owner's own machine did the nightly load). Admin side:
`../local_api_readme.md` → "Beecomm update on demand"; tests `scripts/test_beecomm_sync.js`.

Sales (`analytics.js`): summary vs the previous period with the change split into **volume** and **average spend**
(ΔR = (C₂−C₁)·A₁ + (A₂−A₁)·C₂), daily, by shift, by dish, anomalies (same weekday, median ± 3 MAD and ≥ 20 %).
Labor: hours from the Tabit clock rows (+ corrections), sales per labor hour; with payroll access the **labor cost
from the Allegro admin** (`/labor/daily`, owner 2026-10-27: "calculate with the business logic" — HQ never prices
hours itself): `laborCost` = the restaurant's labor cost (hours after the break rule at 100/125/150% × the role's wage; a tip-based
role — minimum wage + tips — counts only its completion (השלמה), owner 2026-10-28; monthly salary ÷ days) and `payslipGross` = the payslip (tlush) gross, each with its %
of the admin's daily revenue. A month without a saved payroll is built by the admin from the Tabit reports exactly
like a new payroll on the Shifts page (`tabitMonthPayroll` in `admin/server/modules/payroll.js`, nothing saved;
`payrollMonths[].payroll` = saved | tabit | none). Hours with no wage in the admin are counted and named
(`peopleWithoutWage`, `inEmployees`); over 2% of the hours (`complete: false`) the cost is not the real labor cost.
No employer cost (Allegro has none); `employerCostFactorEstimate` is no longer used. Payroll checks (`payroll.js`): missing clock times, duplicates,
overlaps, long shifts, Tabit names Allegro could not match, payroll hours (after the rules) above the clocked hours;
each is accepted, dismissed or corrected with a required note.
Final payroll approval stays in the payroll system. Data quality (`quality.js`): stale and missing data, unknown POS
codes, unmatched Tabit names, unmapped role names, checks without diners/close time. What waits for a decision: `work.js`.

## Bank moves missing from our books (תנועות בנק חסרות בספרים)

Tools › "תנועות בנק חסרות בספרים" (`/accounting/bank-missing`, chain admin; owner 2026-12-25). Pick the company, the bank account and
the period. The right box lists every bank move of the period that has no match number in Hashavshevet (the report's section 1):
date, the payee or party, the card to book it on (an input when there is none or only a guess), the bank reference, the sum, and
how many candidates it has. A click on a line fills the left box with the open book moves that could be its match: the sum must be
the same or within ±5% and the date within ±14 days; the same card and the same reference (or the book reference inside the bank
reference) make a candidate strong and list it first; the tags say what fits. The match itself is made in Hashavshevet — the tool
only shows. When a line has no candidate, tick it; the bar at the bottom exports the ticked lines as a Hashavshevet import file
(Excel with the `jurnal` range, or movein.dat for short references): one journal move per bank line on its card, with the bank's
reference and day, so Hashavshevet's automatic bank reconciliation closes them after the import. The summary boxes (strong / weak /
no candidate / no card) are also filters. Everything is computed by the admin (`GET /finance/bank/missing`, `POST
/finance/bank/missing/export`, `../finance_api_readme.md`); Joya stores nothing.

## Deploy (the Allegro admin's server, hq.allegrogruppo.com)

Not done yet — ask the owner before each step that touches the server.
1. Apply `sql/add-joya.sql` to the `allegro` DB (new `joya_*` tables only, `CREATE TABLE IF NOT EXISTS` +
   `INSERT IGNORE` defaults; single-quoted strings, ANSI_QUOTES-safe).
2. `hq/.env` (mode 600) from `env.joya-hq.example`: a new `JOYA_SESSION_SECRET`, a new `JOYA_API_KEY`,
   `NODE_ENV=production`, `ALLEGRO_API_URL=http://localhost:3021/local-api/v1`. The DB comes from the root `.env`.
3. `cd hq && npm install && npm run build`.
4. Two services next to the admin's (the same way the admin is kept running): `node server.js` and
   `node runner/index.js`, working directory `hq/`. The runner needs a logged-in `claude` CLI for its user.
5. DNS `hq.allegrogruppo.com` → the server, and a site in the web server in front of the admin: TLS, proxy to
   127.0.0.1:4300. Never proxy `/local-api` (the admin's data API stays private).
6. Users need nothing: the admin users log in with their admin e-mail and password; rights follow their admin role.
Do not seed demo records on production; they only make sense with the fake API.
