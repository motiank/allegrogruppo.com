# Finance API (Local Data API, for Joya HQ)

A read-only JSON API that lets Joya HQ answer finance questions from the `allegro_finance` database on the production
MySQL server. It covers all 24 use cases on the
[Pastalina finance use cases page](https://claude.ai/artifact/Fuc2728rtXo45rWzj5RV6d).

**Status: built and deployed on 2026-11-07** (production answers at `http://localhost:3021/local-api/v1/finance` on the droplet). The admin side is done: 28 endpoints, every use case, a settings file
for the accounting rules, and a test that calls every endpoint against a copy of the real data
([section 11](#11-tests)). The Joya side (the chat calculations) is a separate task ([section 10](#10-joya-hq-side)).
**No number here has been checked against Hashavshevet's own reports.** Every answer carries the `not_validated`
warning until the accountant checks that endpoint.

- **Base URL:** `http://localhost:3021/local-api/v1/finance`
- **Code:** `admin/server/modules/financeApi.js`, mounted in `admin/server/server.js` before `localApi.js` (the Local
  Data API ends with a 404 catch-all). Connection pool: `admin/server/sources/financePool.js`.
- **Rules:** `shared/finance_map.json` ([section 5](#5-accounting-rules)).
- **Methods:** `GET` only. The API never writes to any database.
- **Auth:** the same as the Local Data API: this machine only, no login (`local_api_readme.md` → Access control)

---

## Contents

1. [How it fits together](#1-how-it-fits-together)
2. [Conventions](#2-conventions)
3. [Data warnings](#3-data-warnings)
4. [Use case coverage](#4-use-case-coverage)
5. [Accounting rules](#5-accounting-rules)
6. [Endpoints: reference](#6-endpoints-reference)
7. [Endpoints: management](#7-endpoints-management)
8. [Endpoints: accountant](#8-endpoints-accountant)
9. [Errors and limits](#9-errors-and-limits)
10. [Joya HQ side](#10-joya-hq-side)
11. [Tests](#11-tests)
12. [Open decisions](#12-open-decisions)

---

## 1. How it fits together

```
Hashavshevet (SQL Server)
   │  hash-sync, nightly
   ▼
allegro_finance (production MySQL)      allegro (production MySQL)
   │                                       │  Beecomm sales, payroll, labor cost
   └───────────────┬───────────────────────┘
                   ▼
   Admin Local Data API  /local-api/v1/finance/*     (this document)
                   │  localhost only
                   ▼
   Joya HQ  src/services/source.js  →  calculations in src/services/ai.js  →  chat answer
```

Why it is inside the admin Local Data API, and Joya does not read the database directly:

- `hq/CLAUDE.md`: source data reaches Joya only through the Local Data API, and Joya never keeps a copy.
- Use cases 5, 6 and 22 need finance data and admin data together, and the admin already has that data.
- The rule that the Local Data API has no public route also protects this data. **Never add a reverse-proxy route to it.**

**Database access.** The API has its own connection pool. Settings in the root `.env`:

| Variable | Meaning |
|---|---|
| `FINANCE_DB_HOST`, `FINANCE_DB_PORT`, `FINANCE_DB_USER`, `FINANCE_DB_PASSWORD`, `FINANCE_DB_SSL_CA` | The MySQL server of `allegro_finance`. When `FINANCE_DB_HOST` is **not set**, the pool uses the admin's own `DB_*` settings (the same server). |
| `FINANCE_DB_NAME` | Database name. Default `allegro_finance`. |
| `FINANCE_TODAY` | `YYYY-MM-DD`, fixes "today" (tests only). |

A MySQL user with `SELECT` on `allegro_finance` only is planned (decision 6). Creating it is a production change, so the
owner must approve it; until then the admin's user is used.

---

## 2. Conventions

### Response

The same shape as the Local Data API, with two additions to `meta`:

```json
{
  "data": [ ],
  "meta": {
    "company": "pastalina",
    "from": "2026-01-01",
    "to": "2026-08-31",
    "count": 8,
    "sync": { "lastRunAt": "2026-11-06 22:07:13", "status": "done", "dataUpTo": "2026-11-05" },
    "warnings": [ ]
  }
}
```

- `meta.sync` is the last run in `sync_runs`. `lastRunAt` is the MySQL server's own time, as stored (no time zone).
  `dataUpTo` is the date of the newest bank line.
- `meta.warnings` lists the data problems that affect this answer, `high` first. See [section 3](#3-data-warnings).
- `meta.count` is there when `data` is a list. Lists with paging also have `meta.total`.

### Parameters

| Parameter | Format | Notes |
|---|---|---|
| `company` | `pastalina` | **Required everywhere** except `/companies`. `companies.code`. |
| `branch` | Allegro branch id | Comma-separated list; `none` = the rows without a branch. See [Branch rules](#branch-rules). |
| `from`, `to` | `YYYY-MM-DD` | Inclusive. `to` defaults to today, so entries dated in the future are left out. |
| `asOf` | `YYYY-MM-DD` | Balance at the end of that day. Default: today. |
| `account` | `account_key`, e.g. `500059` | Comma-separated list. Unknown → 404. |
| `q` | text | Search in account names (or the exact key). On `/ledger` and `/statement` it replaces `account`: one match → the answer; several → `data: null`, `meta.ambiguous: true` and `meta.accounts` with the matches, so Joya can ask which one; none → 404. |
| `includeUnposted` | `1` | Also count unposted entries. Default: posted only (`status = 1`). |
| `limit`, `offset` | numbers | Lists only. Default 500, maximum 5,000. `meta.total` is the full count. |

### Numbers and dates

- **Money** is in ILS, as a plain number with 2 decimals. The API does not round to whole shekels. Joya does that when it shows the amount.
- **Reports use natural signs:** income and expenses are both plus, and `profit = income − expenses`.
- **Ledger data shows both `debit` and `credit`.** Its `balance` has debit as plus.
- **`accounts.stored_balance` has the opposite sign:** credit minus debit. The API does not return it.
- **Dates** are `YYYY-MM-DD`. The API filters by date, not by `fiscal_year`. A period can cross two years.
- **Every query** filters on `company_id` and `deleted_at IS NULL`.
- **Master data** (account names and groups) is read once per company from the newest year (`meta.masterYear` on
  `/accounts`) and cached for 5 minutes, like every per-company fact. Movement is always read live.
- **IDs repeat between years,** so a link to one entry always holds its year: `/journal/2026/18140`.
- **SQL** uses single-quoted strings (production has `ANSI_QUOTES`) and `execute()` (exact `DOUBLE` values).

---

## 3. Data warnings

The books have real gaps, and a clean-looking number can be wrong. So the API checks the data on each call and returns
warnings. **Joya must show every warning next to the number it affects.**

```json
{
  "code": "income_not_posted",
  "severity": "high",
  "message": "September 2026, October 2026 have almost no income in the books (under 20% of the months before)",
  "affects": ["2026-09", "2026-10"]
}
```

| Code | Rule | What is true today (2026-11-07) |
|---|---|---|
| `no_salary_expense` | A month in the range has income or purchases but no group 720 amount, and an earlier month has one | No salary expense from January 2026. 2025 has 5.56 million. Account 450001 (עובד) has a net debit of 3.88 million. |
| `income_not_posted` | A month before the current one has income under 20% of the average of the 6 months before it | September 2026: 47,075. October 2026: 31,190. A normal month is about 1.5–1.7 million. The last monthly register entry is 31 August 2026. |
| `before_data_start` | The range starts before the first month with income (`info`) | Income starts in April 2025. The first entry is 16 January 2025. |
| `branch_partial` | Part of the amount has no branch: `info` up to 10%, `high` above | See [Branch rules](#branch-rules). |
| `bank_gap` | Open items are more than 5% of the bank movement | Bank 121,642.83 on production (145,338.11 on the local copy, see the next row), books −6,036,913.90, a gap of 6.16 million. |
| `bank_running_balance_differs` | The bank lines added up differ from Hashavshevet's running balance on the last line (`info`) | Production: no. Local copy (after its third sync run): 145,338.11 against 121,642.83, because bank line 3167 (23,695.28 in, dated 2026-01-01) is kept twice by hash-sync, once in year 2024. |
| `bank_matched_differs` | Matched bank lines and matched book lines do not add up to the same amount (`/bank/reconciliation`) | Production: they tie at 103,933.95. Local copy: 127,629.23 against 103,933.95, the same line. |
| `supplier_balances_suspect` | Suppliers in total show a debit balance | 148 suppliers show 13.96 million debit, and 70 show 2.83 million credit. Normally we owe suppliers. Many of the largest are group companies. |
| `unposted_entries` | The range has unposted entries (`info`) | 20 entries, in batches 258 and 259 (March and September 2026). |
| `trial_balance_unbalanced` | Debit and credit of the full trial balance differ | They tie. |
| `other_company_missing` | The answer needs a company that is not loaded (`info`) | Only Pastalina is loaded. |
| `stale_sync` | The last finished run is over 36 hours old (`info`), or the last run failed or none exists (`high`) | |
| `not_validated` | The endpoint's numbers are not yet checked by the accountant (`info`) | On all endpoints. Remove it per endpoint by adding the path to `validated` in `shared/finance_map.json`. |

Severity is `high` when the number should not be used for a decision, and `info` otherwise.

---

## 4. Use case coverage

All endpoints are built and run by the test in [section 11](#11-tests) on the real data (a local copy of
`allegro_finance`, data up to 5 November 2026). "Limit today" says what the data or an open decision still holds back.

| # | Use case | Endpoint | Limit today |
|---|---|---|---|
| 1 | Monthly P&L | `/pnl` | No 2026 salaries; no income after August 2026 |
| 2 | P&L per branch | `/pnl?by=branch` | February–May 2026 income has no branch |
| 3 | Month compared with last month and last year | `/pnl?compare=` | Same gaps as 1 |
| 4 | Cash today and in 30, 60, 90 days | `/cash` | Bank gap; incoming money is unreliable |
| 5 | Food cost % and labor cost % per branch | `/branch-costs` | Payroll data from April 2026 (saved) and July 2026 (Tabit); food accounts = all of group 800 until the accountant's list |
| 6 | Sales system compared with income in the books | `/sales-vs-books` | Beecomm is the sales source (decision 4) |
| 7 | Top suppliers and spending changes | `/spending` | Invoice type `ת` added (decision 7) |
| 8 | Debts, with age | `/aging` | Totals tie, but supplier balances look wrong |
| 9 | Loans and money between group companies | `/intercompany` | One side only; the owner's account list is not confirmed |
| 10 | Questions in plain language | Joya HQ, see [section 10](#10-joya-hq-side) | Not built |
| 11 | Trial balance on any date | `/trial-balance` | |
| 12 | Account card | `/ledger` | |
| 13 | Journal entries | `/journal` | |
| 14 | Bank reconciliation | `/bank/reconciliation`, `/bank/open`, `/bank/balances` | `/bank/balances` = the bank's closing balance per day (the uploaded bank file, else Hashavshevet's bank lines) |
| 15 | Suggested bank matches | `/bank/suggestions` | One-to-one only: 44 of 758 open lines within 30 days |
| 16 | Customer invoices, credit notes, receipts | `/invoices`, `/statement` | |
| 17 | Supplier card, open invoices, payments | `/statement` | Only 75 of 250 suppliers use matching |
| 18 | Issued cheques | `/cheques`, `/cheques/priority`, `/cheques/all`, `/cheques/archive`, `/cheques/image/:id` | "Returned" cannot be found yet. `/cheques/priority` = the Priority history before Hashavshevet (a file, not the DB); `/cheques/all` = both in one table, plus the scanned cheques of the Drive archive; `/cheques/archive` = the scanned cheques (names read from the picture, the bookkeeper's work list) and `/cheques/image/:id` the picture |
| 19 | VAT check and the 874 report | `/vat`, `/vat/issues` | Book totals; 874 data is not understood yet |
| 20 | Tax deducted at source, certificates | `/withholding` | |
| 21 | Allocation numbers | `/allocation-numbers` | The legal limits per date are not confirmed |
| 22 | Salary entries compared with payroll | `/payroll-check` | No 2026 salaries in the books; payroll data from April 2026 |
| 23 | Exceptions | `/exceptions` | "Wrong account" has no rule yet |
| 25 | Drive invoices (the invoice agent) against the books, with a flag written back into Drive | `/invoices/drive-check` | Added 2026-11-08; the match rules are not confirmed by the accountant |
| 26 | The latest invoices the invoice agent found, newest found first (no company; not the books) | `/invoices/drive-latest` | Added 2026-11-22 |
| 27 | The invoice archive in Drive, browsed: companies → suppliers / customers → the files, and any file streamed (no company; not the books) | `/invoices/drive`, `/invoices/drive/file/:id` | Added 2026-12-03 |
| 28 | Invoices entered more than once in the books: one row per document with how many times it was entered (distinct and non-distinct) | `/invoices/duplicates` | Added 2026-12-26 |
| 24 | Change history | `/changes` | Hashavshevet logs account changes, not journal edits |

---

## 5. Accounting rules

These rules live in one settings file, `shared/finance_map.json`, per company code. The accountant can correct them
without a code change. A rule marked `"confirmed": false` still waits for the owner or the accountant.

| Block | What it holds |
|---|---|
| `allegroKey` | The company's key in `shared/restaurants.json` (its branches, used by use cases 5, 6, 22). |
| `vatRate` | 0.18. Beecomm totals include VAT and the books do not. |
| `reportLines` | Account groups of each P&L line (below). |
| `balanceGroups` | Groups of cash, customers, register customers, suppliers, VAT, payroll and tax, fixed assets, shareholders. |
| `groupLabels` | Names for the groups that have no name in Hashavshevet. |
| `foodCostAccounts` | `null` = every account of group 800. The accountant's list of food accounts goes here. |
| `invoiceTypes` | Entry types: supplier invoices, customer invoices, customer credit notes, the withholding payment type. |
| `vatAccounts` | Sales, input, fixed-asset and settlement VAT accounts. |
| `withholdingAccounts` | The accounts that hold tax deducted at source. |
| `branches` | The branch table (below). |
| `intercompany` | Accounts of group companies, loans and shareholders. |
| `allocationNumber` | The legal limit per date for use case 21. |
| `validated` | Endpoint paths checked by the accountant; they stop carrying `not_validated`. |

### Account groups

`accounts.group_code` decides the report line.

| Group | Name | Report line |
|---|---|---|
| 700 | הכנסות | Income |
| 800 | קניות | Purchases (food cost) |
| 720 | הוצ' שכר | Salaries |
| 900 | הנהלה וכלליות | General expenses |
| 100, 110, 130 | קופות, בנקים, bank deposit | Cash and bank |
| 200, 210 | לקוחות, לקוחות קופה רושמת | Customers |
| 500 | ספקים | Suppliers |
| 400 | מע"מ | VAT |
| 410, 420, 450, 510 | Tax, employee institutions, employees, pension funds | Payroll and tax liabilities |
| 300 | רכוש קבוע | Fixed assets |
| 490 | בעלי מניות | Shareholders |

Groups 0, 105, 130, 250, 510 and 550 have no name in Hashavshevet. Their labels come from `groupLabels`.

- `800` holds food and kitchen supplies together. The account names separate them: `קניות`, `קניות ירקות`, `קניות מוצרי מטבח`. The food cost line needs the accountant's list of what counts (`foodCostAccounts`).
- `720008 טיפים` looks like a salary account, but it is in group 450, so it isn't in the salaries line. The accountant should confirm this.

### Entry types

| Type | Name in Hashavshevet | Used as |
|---|---|---|
| `ח18`, `תצ`, `ת23`, `חק` | Input VAT invoices | Supplier invoice |
| `ת` | *(not in Hashavshevet's type table)* | Supplier invoice. 1,628 entries, nearly all in 2025: expense account + supplier + input VAT, like `ח18`. Added on 2026-11-07; the accountant should confirm (decision 7). |
| `ע` | מס עסקאות | Customer invoice |
| `חז` | זיכוי | Customer credit note |
| `0` | ניכוי במקור מספ | A payment entry (debit the supplier, credit the bank). The tax deducted at source is its credit line on `410001`; 3,270 entries carry one, nearly always 0. |
| *(empty)* | | Every other entry: bank, cash, register, payroll and transfer entries (9,087 entries). |

### Branch rules

A branch is found by the first rule that works. Each row returns `branchSource`, so the method is visible.

1. **`cost`:** `journal_entries.cost_code`, after trimming (it can hold spaces).
2. **`account`:** the account itself: its own `cost_code` (the 720 salary accounts have one), the branch's `accounts` list in `finance_map.json`, or one of the branch's `words` in the account name, such as `800003 קניות - רעננה`. `GET /branches` lists the result.
3. **`description`:** the entry's description names the branch, such as `רושמת ראש פינה 08-26`. This is the weakest rule.
4. **`none`:** shown as "No branch" and never spread over the branches.

| Cost code | Name in Hashavshevet | Allegro branch | Allegro id | Words |
|---|---|---|---|---|
| 101 | רמת החייל | רמת החיל | `6012624f0d491ef6429e127c` | רמת החייל, רמת החיל |
| 102 | ראש פינה | ראש פינה | `655ef6eb9df0c279bbfb7482` | ראש פינה |
| 103 | רעננה | רעננה | `5ff419934676f0fddabaef3a` | רעננה |
| 104 | גויה הרצליה | הרצליה (decision 5, not confirmed) | `5fd7030f4f421bfe0e2e13bd` | הרצליה |

The design test used text matching for rules 2 and 3. These were the results, in ILS:

| Line | 2025 with a branch | 2026 with a branch |
|---|---|---|
| Income | 99.9% | 51% (January and June–August only) |
| Purchases | 86% | 98% |
| General expenses | 80% | 75% |
| Salaries | 95% | none posted |

February–May 2026 income has no branch in its entries (`הכנסות 2.26`), so the books cannot split it. For those months,
`/branch-costs` uses Beecomm sales and returns `revenueSource: "beecomm"`.

### Open items and age of debt

- A line is **matched** when `ledger_matches.journal_line_id` points to it, the match was made by `asOf`, and every line of that match is dated by `asOf` (else its partner is missing from the picture). In the test, the open items of every customer and supplier added up to the account's balance.
- Only 10 customers and 75 suppliers use matching (`method: "matched"`). For the others, the API applies payments to the oldest invoices first (`method: "oldest_first"`). A payment larger than the invoices stays as one open item with a minus (`unapplied: true`).
- Partial matches: when the matched lines of an account do not net to zero, the remainder is one open item (`residual: true`), so the open items always tie to the balance.
- The age is counted from `due_date`, and from `value_date` if there is no due date. Open items with a minus (unmatched payments) sit in the bucket of their own date.
- Buckets: `current` (not yet due), `1-30`, `31-60`, `61-90`, `90+`.

---

## 6. Endpoints: reference

### `GET /finance/companies`

Companies in `allegro_finance`, their years, and their link to `shared/restaurants.json`. No `company` parameter.

```json
{ "code": "pastalina", "name": "Pastalina", "taxId": null, "allegroKey": "pastaLina", "allegroLabel": "פסטה לינה", "years": [2024, 2025, 2026], "rules": true }
```

(On production `years` is `[2025, 2026]`. The local copy also has 2024: one entry and one bank line are kept in that year by hash-sync; see `bank_running_balance_differs`.)

### `GET /finance/status?company=`

How complete and how fresh the data is. Joya should read this before a finance answer.

```json
{
  "lastRun": { "at": "2026-11-06 22:07:13", "status": "done", "changedRows": 1, "error": null },
  "dataUpTo": "2026-11-05", "dataStart": "2025-04", "firstEntry": "2025-01", "years": [2024, 2025, 2026], "masterYear": 2026,
  "banks": [ { "accountKey": "110011", "name": "בנק הפועלים 584-136663", "bankBalance": 145338.11, "lastRunningBalance": 121642.83,
               "bookBalance": -6036913.90, "bankOpen": 17708.88, "bookOpen": -6140847.85, "openBankLines": 758, "openBookLines": 943 } ],
  "suppliers": { "debitCount": 148, "debitTotal": 13955101.77, "creditCount": 70, "creditTotal": 2827511.80 },
  "months": [
    { "month": "2026-08", "income": 1740679.31, "purchases": 499504.12, "salaries": 0, "general": 400167.83, "unposted": 0, "entries": 1131, "warnings": ["no_salary_expense"], "complete": false },
    { "month": "2026-09", "income": 47075.38, "purchases": 429982.44, "salaries": 0, "general": 255288.23, "unposted": 19, "entries": 819, "warnings": ["no_salary_expense", "income_not_posted", "unposted_entries"], "complete": false }
  ]
}
```

(Real figures.) `complete` is `false` when a month has a `high` warning. Months end at the current month.

### `GET /finance/accounts?company=[&group=][&q=][&includeBank=1][&asOf=]`

Accounts with their group, line, branch and balance up to `asOf`. `group` is a comma-separated list.
`includeBank=1` adds supplier bank details. Leave it off unless the user asked for them. Employee details are personal data.

```json
{ "accountKey": "500059", "name": "וואלט אנטרפריזס ישראל בע\"מ", "group": 500, "groupName": "ספקים", "line": null,
  "branch": null, "branchName": null, "branchSource": null, "costCode": null, "taxFileNum": "515887156", "isGroupCompany": false,
  "debit": 0, "credit": 1421109.86, "balance": -1421109.86 }
```

(Real figures: Wolt's account has only credits, 1.42 million.)

### `GET /finance/branches?company=`

The table from [Branch rules](#branch-rules), with the accounts rule 2 gives to each branch and `confirmed`.
`meta.allegroBranches` lists the company's branches in `shared/restaurants.json`.

---

## 7. Endpoints: management

### `GET /finance/pnl?company=&from=&to=[&by=month|year|branch|account][&branch=][&compare=prev_period|prev_year][&includeUnposted=1]`

Use cases 1, 2, 3. Posted lines of the report groups. `by` defaults to `month`; empty months are kept with zeros.

Real numbers, `from=2026-08-01&to=2026-08-31&compare=prev_year`:

```json
{
  "period": "2026-08",
  "income": 1740679.31, "purchases": 499504.12, "salaries": 0, "general": 400167.83, "profit": 841007.36,
  "compare": {
    "period": "2025-08",
    "income": 1894955.08, "purchases": 1012758.28, "salaries": 654536.89, "general": 770252.79, "profit": -542592.88,
    "change": { "previous": -542592.88, "change": 1383600.24, "changePct": 255 }
  }
}
```

This answer carries `no_salary_expense`. Without the warning, the example shows a profit of 841,007 for August 2026,
which is false.

- `meta.totals` has the whole range; with `compare`, `meta.compare` has the compare range and its totals.
- `compare=prev_period`: the same number of whole months before `from` (or the same number of days).
- `by=branch`: one row per branch for the whole range, and "No branch" as its own row (`branch: null`). Each row has
  `branchName`, `costCode` and `branchSource` = the amount found by each rule (`cost`, `account`, `description`).
  The answer carries `branch_partial`.
- `by=account`: `accountKey`, `name`, `group`, `line`, `amount` (and `compare` per account).
- `branch=` filters the lines by their resolved branch; `none` keeps the lines without one.

### `GET /finance/cash?company=[&asOf=]`

Use case 4. Real numbers from the local copy, for 7 November 2026 (production gives `bankBalance: 121642.83`):

```json
{
  "bankBalance": 145338.11, "bankBalanceDate": "2026-11-05", "lastRunningBalance": 121642.83, "bookBankBalance": -6036913.90,
  "banks": [ { "accountKey": "110011", "name": "בנק הפועלים 584-136663", "balance": 145338.11, "date": "2026-11-05" } ],
  "chequesOut": {
    "next30": { "count": 66, "amount": 677134.05 },
    "days31to60": { "count": 34, "amount": 398503.38 },
    "days61to90": { "count": 21, "amount": 181251.38 },
    "later": { "count": 176, "amount": 1276449.84 }
  },
  "chequesDueNotCleared": { "count": 126, "amount": 438503.05 },
  "expectedIn": { "overdue": 6483888.25, "next30": 0, "days31to60": 0, "days61to90": 0, "later": 0 },
  "projected": { "day30": -970298.99, "day60": -1368802.37, "day90": -1550053.75 }
}
```

- `bankBalance` is the bank lines added up (`bank_lines`), **not the books**. `lastRunningBalance` is Hashavshevet's own running balance on the last line (only for `asOf` at the data end). On production the two agree (121,642.83); on the local copy they differ by one line, see `bank_running_balance_differs`.
- `chequesOut` uses `cheques.due_date` after `asOf`. The dates run to 2036, because of a real monthly series.
- `chequesDueNotCleared`: due by `asOf` and not matched to the bank. `expectedIn`: open invoices of real customers (group 200, not the register accounts) by due date; credit card money is left out, because `100020 קופת אשראי` isn't reliable yet. Nearly all of it is overdue, and `overdue` is **not** in `projected`.
- `projected.day30 = bankBalance + expectedIn.next30 − chequesDueNotCleared − chequesOut.next30`, and so on.
- The result always has `bank_gap` and `supplier_balances_suspect` while those rules are true.

### `GET /finance/branch-costs?company=&from=&to=[&branch=]`

Use case 5. Per branch per month, for the company's Allegro branches. Up to 400 days: it reads the admin's labor data
per branch-month (the same as `/labor/daily`), which is slow.

```json
{ "branch": "5ff419934676f0fddabaef3a", "branchName": "רעננה", "month": "2026-08", "revenue": 672225.42, "revenueSource": "books",
  "beecommNet": 692922.94, "booksIncome": 672225.42, "foodCost": 192873.10, "foodPct": 28.69,
  "laborCost": 156122.26, "laborPct": 23.22, "laborSource": "saved", "payrollGross": 225226.68, "salariesBooks": 0, "employees": 72 }
```

(Real figures, Raanana, August 2026.)

- `revenue`: the branch's income in the books; when a month has none (February–May 2026), Beecomm's total without VAT (`revenueSource: "beecomm"`). `beecommNet` is always shown for comparison.
- `foodCost`: group 800 lines with that branch (or the `foodCostAccounts` list). `laborCost`: the restaurant's labor cost of the admin (`/labor/daily` → `laborCost`), `payrollGross` its payslip gross, `laborSource` = `saved` payroll, `tabit`, or `none`.
- `meta.noBranch` lists the income, purchases and salaries per month that have no branch.

### `GET /finance/sales-vs-books?company=&from=&to=[&branch=]`

Use case 6. Per month and branch: Beecomm sales without VAT, income in the books, and the difference. Up to 400 days.
Each month also has a company total row (`branch: null`) that adds the income without a branch (`booksNoBranch`).

```json
{ "month": "2026-08", "branch": "5ff419934676f0fddabaef3a", "branchName": "רעננה", "salesSystem": 692922.94, "salesDays": 31,
  "books": 672225.42, "difference": -20697.52, "differencePct": -2.99 }
{ "month": "2026-08", "branch": null, "branchName": "Company total", "salesSystem": 1774569.08, "books": 1740679.31, "booksNoBranch": 17610.67,
  "difference": -33889.77, "differencePct": -1.91 }
```

(Real figures.) The page says "Tabit", but in this repo Beecomm holds the sales and Tabit holds shifts (decision 4).
August 2026 ties within 2%; in September 2026 the books have 47,075 against 1.33 million of sales (`income_not_posted`).

### `GET /finance/spending?company=&from=&to=[&by=supplier|account|group][&branch=][&top=20][&compare=prev_period|prev_year]`

Use case 7. By supplier: credit lines on group 500 accounts in entries of a supplier invoice type, with VAT. By account
or group: expense lines (groups 800, 720, 900) without VAT. `top=0` returns all rows. `branch=` keeps the lines of those
branches only.

Real numbers, 2026 until today:

```json
[
  { "accountKey": "500059", "name": "וואלט אנטרפריזס ישראל בע\"מ", "group": 500, "groupName": "ספקים", "amount": 894372.06, "entries": 174 },
  { "accountKey": "500082", "name": "גמלא הראל עסקה משותפת", "group": 500, "groupName": "ספקים", "amount": 573196.44, "entries": 15 },
  { "accountKey": "500001", "name": "אימפורט פור יו בע\"מ", "group": 500, "groupName": "ספקים", "amount": 521191.00, "entries": 196 }
]
```

With `compare`, each row also has `previous`, `change` and `changePct`. `meta.total` is the sum of all rows before `top`.

### `GET /finance/aging?company=&side=customers|suppliers[&asOf=][&account=][&excludeGroupCompanies=1]`

Use case 8. See [Open items and age of debt](#open-items-and-age-of-debt). Plus = owed: for suppliers, the company
owes the supplier; for customers, the customer owes the company. Accounts with a zero balance and no open items are
left out.

```json
{ "accountKey": "500059", "name": "וואלט אנטרפריזס ישראל בע\"מ", "group": 500, "isGroupCompany": false, "balance": 1421109.86, "openTotal": 1421109.86,
  "openCount": 227, "oldest": "2025-07-20", "buckets": { "current": 0, "1-30": 81250.32, "31-60": 51256.45, "61-90": 101984.83, "90+": 1186618.26 },
  "method": "matched", "tie": true }
```

(Real figures.) `meta.totals` has the same buckets, `meta.methods` counts the two methods, `meta.untied` lists accounts
whose open items do not add up to the balance (none today). The supplier side always has `supplier_balances_suspect`
while the rule is true.

### `GET /finance/intercompany?company=[&asOf=][&from=]`

Use case 9. Balances up to `asOf` and movement (from `from`, default: all) of the accounts listed under `intercompany`
in `shared/finance_map.json`. Plus = debit (they owe the company).

The largest supplier debit balances are group companies or related parties. These are candidates, and the owner must
confirm the list (`confirmed: false`):

| Account | Name | Debit balance |
|---|---|---|
| 500084 | חצרי א.ב ארזים בע"מ | 2,027,583 |
| 500115 | פרימיום איטליה | 1,940,172 |
| 500064 | ג'ויה רום בע"מ | 1,881,861 |
| 500117 | אלגרו גרופו בע"מ | 703,333 |

Also listed: `200040 אלגרו גרופו בע"מ` (credit 590,800), `105001 הלוואה חצרי א.ב. - ראש פינה` (zero), and group 490
(`490002 אן קור שירותי`, credit 2,282,000; `490003`, zero). Each answer has `other_company_missing`, because only
Pastalina's side is loaded.

---

## 8. Endpoints: accountant

### `GET /finance/trial-balance?company=[&asOf=][&from=][&group=][&includeUnposted=1]`

Use case 11. Debit, credit and balance per account, up to `asOf`. With `from`, `debit` and `credit` are the movement of
that period and `opening` the balance before it (`opening + debit − credit = balance`).

```json
{ "accountKey": "110011", "name": "בנק הפועלים 584-136663", "group": 110, "groupName": "בנקים", "debit": 36479379.57, "credit": 42480605.77, "balance": -6001226.20, "lines": 8591 }
```

(Real figures as of today. Two posted entries are dated after today, so the bank's balance of all entries, −6,036,913.90,
needs `asOf=2026-12-31`.) `meta.totals` shows debit equal to credit (`meta.balanced`); the full list carries
`trial_balance_unbalanced` if not. Balances run across years: in the design test, the posted lines of all years together
matched Hashavshevet's stored balance for 411 of 411 accounts.

### `GET /finance/ledger?company=&account=|q=&from=&to=[&includeUnposted=1][&limit=][&offset=]`

Use case 12. The account card (כרטסת).

```json
{ "date": "2026-09-20", "dueDate": "2026-09-20", "year": 2026, "transId": 16268, "lineId": 38232, "batch": 225, "type": "ח18", "reference": 0, "reference2": 70821,
  "description": "וואלט אנטרפריזס ישראל בע\"מ", "details": null, "costCode": null, "counterAccount": "900021", "counterName": "עמלות - רמת החייל",
  "debit": 0, "credit": 16802.37, "runningBalance": -1306296.66, "posted": true, "matched": false, "matchKind": null, "chequeId": null, "documentId": null }
```

(Real line.) `reference2` = Hashavshevet's אסמכתא 2 (`null` when 0): on a supplier invoice it holds the supplier's invoice number while
`reference` is often 0 — never drop it (owner 2026-12-03). The same field is on the book rows of `/statement`, `/bank/open?side=book`,
`/bank/suggestions` (the candidates) and the report's sections 2 / 2ב (`/bank/report`: the HTML and Excel column "אסמכתא 2", the `q`
filter searches it), and `statement_compare` pairs their document number with it too. `meta.openingBalance`, `closingBalance`, `debit`, `credit` and `total` are always there. `runningBalance`
is worked out from the start of the account, not from `offset`. `matched` is a ledger match or, on a bank account, a
bank match (`matchKind`).

### `GET /finance/journal?company=[&batch=][&reference=][&from=][&to=][&account=][&type=][&q=][&posted=0|1][&limit=][&offset=]`

### `GET /finance/journal/:year/:transId?company=`

Use case 13. A list of entries (every filter optional; `reference` also matches `reference2` and `reference3`; `q`
searches the description, details and account names), or one entry with its `lines`, `document` (with its lines) and
`cheque`. An entry can have many lines; in the list, `lineCount` shows how many. 3,039 lines are one-sided
(`Changable = 7`). They net to zero overall, so an entry's own lines may not balance (`balanced` on the single entry).
Show them as they are.

### `GET /finance/bank/reconciliation?company=[&account=]`

Use case 14. Per bank account, all years together, with the age of the open items.

Real numbers from the local copy (production: `bankBalance` 121,642.83, `bankMatched` = `bookMatched` = 103,933.95, `gap` 6,158,556.73):

```json
{
  "accountKey": "110011", "name": "בנק הפועלים 584-136663",
  "bankBalance": 145338.11, "lastRunningBalance": 121642.83, "lastLineDate": "2026-11-05", "bookBalance": -6036913.90,
  "bankOpen": 17708.88, "bookOpen": -6140847.85, "openBankLines": 758, "openBookLines": 943,
  "bankMatched": 127629.23, "bookMatched": 103933.95, "gap": 6182252.01,
  "openAge": {
    "bank": { "0-30": { "count": 107, "amount": 632757.40 }, "31-90": { "count": 79, "amount": -280822.77 }, "91+": { "count": 572, "amount": -334225.75 } },
    "book": { "0-30": { "count": 224, "amount": -1674581.31 }, "31-90": { "count": 102, "amount": -626154.09 }, "91+": { "count": 617, "amount": -3840112.45 } }
  }
}
```

`bankMatched` should equal `bookMatched`; if not, the answer carries `bank_matched_differs` (`high`). On the local copy
they differ by bank line 3167 (23,695.28). Bank side: money in is plus. Book side: debit is plus.

### `GET /finance/bank/open?company=&side=bank|book[&account=][&minAge=][&from=][&to=][&includeUnposted=1][&limit=][&offset=]`

Use case 14. The open lines, oldest first. Bank line `direction` is `in` or `out`; a book line has `side`,
`counterAccount` and `chequeId`. `meta.total` and `meta.amount` cover the whole selection. A bank cheque line (`details`
שיק / החזרת שיק / בטול שיק, `reference` = the cheque number) also has `payee` and `payeeSource`: the beneficiary from
`cheques.payee_name` (`cheques`), else from the journal entry on the bank account with that reference and the same amount
(`journal`), else from the Priority cheque file (`priority` — the cheque was written in Priority before Hashavshevet, see
`/cheques/priority`; the name is known, the cheque is still not in the books), else from the **cheque archive in
Drive** (`image` — the name was READ FROM THE SCANNED CHEQUE with that number and amount, see `/cheques/archive`; 2026-11-16;
`image_guess` = an unsure reading, `payee` = the guess), else
`missing` (`payee` null — the cheque is not in Hashavshevet yet); with a duplicate number the row with the same amount
wins, and with the same amount Hashavshevet's name wins over Priority and over the picture (`admin/server/modules/chequePayees.js`, also used by
`/bank/suggestions`, the report and the Local Data API's `/bank/transactions/stored`). Every cheque line whose picture is in the
archive (same number and amount, else the only picture of that number) also carries `imageId` (the Drive file) and `image`
(its Drive link); the report shows it as 📷, streams it through `/cheques/image/:id` and opens it in a modal over the page (2026-11-18). **Transfer lines** (העברה מהבנק / לאחר / זה"ב, money out; 2026-11-13) get `payee` / `payeeSource` `events` and `event` `{ payee, payeeAccount, submittedAt, executedAt, submittedBy, status }` from the bank's transaction status file (`bank_events`, uploaded on the admin Upload page; `admin/server/modules/bankEvents.js`: the one order with the same amount executed on that day or up to 4 days before; `meta.events` = `{ lines, found, ambiguous, none }`); in the report, a section-2 book line paid by transfer gets the same `event` and `kind` `transfer`. **The uploaded bank file** (2026-11-15; `bank_transactions`, the admin's Upload page; `admin/server/modules/bankFileNames.js`) then names every bank line still without a name — above all **money that came in**, which no other source names: the file row with the same account, day, reference and signed amount gives `payee` / `payeeSource` `bank_file`, `payeeRole` `from` ("המבצע: <name>", money in from that party — shown "מאת: <name>" in the report) or `to` ("לטובת: <name>", money out), and `payeePurpose` when the bank's text has "עבור: …"; `meta.bankFile` = `{ lines, found, from }`. Owner's case: the 50,000 of 10/4/2026 with reference 452606556 is money IN from אן-קור, not the transfer TO אן-קור of the same day (reference 452609196, matched in the books). `meta.payees` =
`{ lines, found, priority, image, imageGuess, withImage, missing[, error][, archiveError] }` (`priority` and `image` = lines named by that
source only, counted in `found` too; `imageGuess` is in neither `found` nor `missing`; `archiveError` = Drive could not be read, the archive added nothing).
**The card (כרטסת) of every bank line** (2026-11-18, owner: "the card index number next to each line, to complete every row; one card for
all employees — make sure it is an employee by the admin's employees table or another way; no supplier, no other role → the employees card,
in color"): `admin/server/modules/bankLineAccounts.js` adds `counterAccount` (the Hashavshevet account key), `counterName`, `counterSource`,
`counterBasis` (one Hebrew sentence: why) and `counterEmployee` (true = the one employees card, `shared/finance_map.json` → `employees.account`,
450001 "עובד" for Pasta Lina) to each bank line. `counterSource`, in order: `books` (the cheque is in Hashavshevet: the account it was booked on —
`booksAccount` on the row), `name` (an account with the payee's name: exact, without spaces, cut short by the bank file, or a fixed alias of
`finance_map` → `cardAliases`, e.g. "מע\"מ" → 400004, Wolt's bank names → the customer when money comes in / the supplier when it goes out),
`employee` (Priority wrote the cheque on the employees' supplier — `payeeSupplier` on the row, 108 "עובדים" — or the name is in the admin's
employee tables: `employees`, `shift_employees`, the Tabit shifts and rota), `history` (past journal entries carry this name on one account — the
journal keeps the person's name on the shared employees card too), `employee_guess` (a person's name, two to four words, no company word, with no
card anywhere → the employees card, to check), `text` (a line without a name: the account the bookkeeper matched the same bank text to before, at
least 2 lines and 60 % on one account; only texts that name the other side — card companies, fees, deposits, direct debits, the authorities).
An employee is paid, never pays: money in never gets the employees card. `meta.cards` = `{ rows, found, books, name, employee, history,
employeeGuess, text, missing, employeesAccount[, error][, adminError] }` (`adminError` = the admin DB's employee tables could not be read; the
Priority names and the history still work). Nothing is stored; the context (accounts, histories, names) is cached 5 minutes.

- `is_matched = 1` with `match_num` means a bank line is matched.
- `bank_matches.linked_id` with `side = 'book'` is a `journal_lines.line_id`, not a `trans_id`.

### `GET /finance/bank/balances?company=[&account=][&from=][&to=]`

The bank account's closing balance at the end of each bank day (owner 2026-11-12, for the future cheques: the real
balance up to the last bank day, the expected balance after it). Two copies of the same statement are read and merged,
one row per day: the **bank file** the admin uploads (`bank_transactions` in the `allegro` DB, the accounts of the company
in `shared/restaurants.json` → `bank_accounts`; the day's closing = the first row of the day in the latest upload, the
file is newest first) and **Hashavshevet's bank lines** (`bank_lines.running_balance` of the last line of the day by
`bank_line_id`, the company's bank accounts or `account=`). A day in both takes the file, unless the file's day is
**provisional** — uploaded on that same day, when the bank still adds and reverses lines (on 2026-10-26 a morning file
held 10 returned cheques that the final statement has not) — then Hashavshevet's day. `from` defaults to 45 days before
today, `to` to today. Minus = overdraft.

- `data[]`: `{ date, balance, lines, source: bank_file | hashavshevet, provisional? }`.
- `meta`: `last` (the newest day of both: `{ date, balance, source, provisional? }`), `agree` (the two copies give the
  same balance on their last common finished day; `null` when they share none), `sources.bankFile` /
  `sources.hashavshevet` (`accounts`, `days`, `lastDate`, `lastBalance`), `accounts`, `fileAccounts`. `account=` reads
  Hashavshevet only.
- Pure helpers, tested: `balanceSeries` (per-account closings → one row per day with the sum of the accounts' last known
  balances), `mergeBalanceSeries`.

### `GET /finance/bank/suggestions?company=[&account=][&days=30][&minAmount=][&limit=][&offset=]`

Use case 15. Suggestions only: nothing is matched, and the accountant does the match in Hashavshevet. One open bank line
to one open book line with the same amount and direction (money in = a debit on the bank account), up to `days` apart.

```json
{ "bankLineId": 208, "account": "110011", "bankDate": "2025-05-12", "reference": 10213, "details": "שיק", "direction": "out", "amount": 416,
  "candidates": [ { "lineId": 9844, "year": 2025, "transId": 3242, "date": "2025-05-30", "reference": 832, "description": "שיק", "amount": 416, "daysApart": 18 } ],
  "confidence": "single" }
```

(Real line.) `confidence` is `single` with one candidate, and `many` with more. `meta` counts the open lines of both
sides and the single/many answers.

**One-to-one matching won't solve this alone.** Today, within 30 days: 44 of 758 open bank lines get a suggestion (26
single, 18 many). The next step is many-to-one matching, where several book lines add up to one bank line. Credit card
deposits are the likely case, but this is not built.


### `GET /finance/bank/report?company=[&account=][&from=][&to=][&format=json|html|xlsx]` and `GET /finance/bank/report/accounts`

The detailed bank reconciliation report (דוח התאמת בנק מפורט) of the admin menu, `admin/server/modules/bankRecon.js`,
for Joya HQ (page `/accounting/bank-recon`, calc `bank_recon_report`). Not a JSON envelope with warnings like the
other endpoints: `format=json` → `{ data: report, meta: { company, account, from, to } }`; `html` → the Hebrew RTL page
(`shared/bankReconHtml.js`; in the browser every section collapses on its title and the columns פרטים, מוטב and חשבון נגדי
have a Google-Sheets-like filter — icon in the header, a panel with a search box and the values with checkboxes, a
"מסונן" line above the total; `bankReconBehavior` in the same file, embedded in the page and called by the admin page); `xlsx` → the Excel file (`Content-Disposition: attachment`). `to` defaults to today,
`from` to 1 January of `to`'s year, `account` to the company's first bank account. The report, as of `to`: `summary`
(bankBalance = Hashavshevet's running balance after the last line ≤ `to`; bookBalance; bankOpen, bookOpen,
chequesOpen, bookFutureMatched, chequesCleared with counts and totals; expectedBookBalance; unexplained), `notes`
(Hebrew), and the rows `bankOpen` (cheque lines with `payee` / `payeeSource` and `imageId` / `image` of the scanned cheque, see `/bank/open`; `summary.bankOpen.cheques` =
`{ count, found, missing, missingTotal }`), `bookOpen` (cheques excluded), `bookFutureMatched`, `chequesCleared` (clearing
date in the period; status cleared / cleared_group), `chequesOpen` (past_due / not_due / cleared_unmatched), `chequesStale` (section
3ג: past due by more than 60 days, see below). **Every row carries its card
(כרטסת, 2026-11-18)**: `counterAccount` / `counterName` — the books' own on sections 2 and 3 (section 3 from the cheques module, `counterSource`
`books`), `bankLineAccounts.js`'s on section 1 (`counterSource`, `counterBasis`, see `/bank/open`); `counterEmployee` = the one employees card
in every section; `report.employees` = `{ account, name }`; `summary.bankOpen.accounts` = `meta.cards` of `/bank/open` + `missingTotal`,
`employeeTotal`; a note counts them. The HTML has a "כרטסת" column (filterable) in sections 1, 3א and 3ב, the employees card in blue (a guess
lighter, with "?"), a tooltip with the basis; the Excel has "כרטסת", "שם הכרטסת", "מקור הכרטסת" (section 1) and the blue fill. The filter
`party=<key>` matches section-1 and section-3 rows by their card too, and the facets name a keyed party by its card ("עובד (450001)")
while each employee's own name stays a party. "Open" =
no `bank_matches` row with `matched_on` ≤ `to`. Money into the bank is plus on both sides. `/bank/report/accounts` →
`{ data: [{ code, name, banks: [{ key, name, from, dataUpTo, lines }] }], meta: { today } }`. Test:
`node --test scripts/test_bank_recon.js`.

**Noise (2026-11-15, owner: "a noise cancellation toggle button: de facto cancelled cheques (older than 60 days), two
opposite moves with the same details (name and sum) on the books or the bank").** `shared/bankReconNoise.js` tags, on the
whole report, `noise: { rule: "reversal", with }` on each of two opposite rows with the same name (bank: the payee, else the
reference, e.g. a cheque and its return; books: the counter account, else the description) and the same amount within 90
days; `noise` = `{ count, total, sections, pairDays, rules }`. A section-3ב cheque past its date by more than 60 days and
not cleared is NOT noise (owner, same day: "those lines should be handled"): it gets `todo: { rule: "stale_cheque" }`,
`todo` = `{ count, total, staleDays, sections, rules }`, the page shows a red "לטיפול" box and marks the rows, and no filter
hides them. `noise=hide` is a filter like the others (the rows are left out, `filtered` says
kept of all, label "ללא רעשים"); the HTML page starts with the noise rows hidden and a button shows them (the summary always
includes them); the Excel has a "רעש" column.
**Section 3ג and the Hashavshevet import file (2026-11-18, owner: "the unpaid old cheques: a section 3ג of cheques over 60 days;
cancelled — never reached the beneficiary — or rejected by the bank; export to Hashavshevet moves import Excel; checkboxes per row,
select all, filters").** The cheques past their date by more than 60 days and not cleared leave 3ב for `chequesStale` (section 3ג;
`summary.chequesStale` = `{ count, total, staleDays, bounced, bouncedTotal, employees, buckets }`, part of the tie-out like 3ב). Each row
carries `bounced: { date, bankLineId }` when an open bank line "החזרת שיק" has its number and amount, and `suggestedAction` `bounced` /
`cancel`. A cheque reversed by a plain journal entry (the import below: same reference, same accounts, negative amount — or the accounts
swapped with a positive one, no cheque_id) is treated as cancelled (`summary.reversedCheques`, a note) although Hashavshevet's cheques
module does not know it. The HTML has a selection mode in every section (`bankReconBehavior`: "בחירה" → a checkbox column, "בחר הכל"
for the rows the filters leave visible, count and sum, "Excel של השורות שנבחרו"); section 3ג adds a date, an action per row (בוטל /
חזר מהבנק / להשאיר) and the buttons "קובץ ייבוא לחשבשבת (Excel)" / "movein.dat". The page posts a form field `payload` (JSON) to the
relative `export`: `POST /admin/bank-recon/export` (admin) or `POST /finance/bank/report/export` here (Joya: `/api/joya/finance/export`).
Body: `{ company, account, from, to, kind: "rows" | "hashavshevet", section, ids, format: "xlsx" | "movein", actions: { chequeId: { action,
date } }, date }` → the file (`admin/server/modules/bankRecon.js` `bankReconExport`; only cheques that are in 3ג can be reversed).

*What Hashavshevet imports (investigated 2026-11-18 from its own tables `ImportJournal`, `ImportJournalErrCode`, `ImportLog` in the copy
and the guides jurnalfromexcel.pdf / exceltohash.pdf / ImportTextJournal.pdf on h-erp.co.il; `admin/server/modules/hashavshevetMoves.js`):*
- Excel: כללי › ממשקים › יבוא תנועות הנה"ח › "יבוא מטבלת ODBC" › Excel Files. The sheet needs a header row, a **defined name on the data
  range** (Hashavshevet lists the table by it; "NONAME" = missing), text cells for keys / references, numbers for amounts. The bookkeeper maps
  the columns to Hashavshevet's fields once and saves the mapping. Our headers are the field names of Hashavshevet's staging table
  `ImportJournal` (TransType, Reference, Reference2, DueDate = תאריך אסמכתא, ValueDate, Description, DebID1, DebsuF1, CredID1, CredsuF1,
  DET2), the defined name is `jurnal`, a second sheet "הסבר" holds the steps. Checks on import (error codes Journal.001–055): 9-digit
  references, existing accounts, debit = credit when both sides are given, valid dates.
- movein.dat (the "short method" the bookkeeper already imports — ImportLog "ShortJournal", `C:\hash\rep\movein.dat`): fixed 90-character
  records in cp1255 — debit key 1–8, credit key 9–16, reference 17–21 (5 digits: a 6-digit cheque number is refused), reference date ddmmyy
  22–27, reference 2 28–32, value date 33–38, amount 39–50, currency 51–53, details 54–75, foreign amount 76–87, filler, CRLF.
- The move itself = Hashavshevet's own storno of a cheque (seen in the copy): the cheque's entry again with a **negative amount** on both
  sides — debit the supplier / employees card, credit the bank, reference = the cheque number, value date = the cancellation day (bounced:
  the bank's return day), details "ביטול שיק N – לא נפרע" / "שיק N חזר מהבנק DD/MM". The import cannot set `cheque_id`: the cheques module
  keeps listing the cheque until it is cancelled there too; the books are right after the import.

**Rows dated before the period (2026-11-18, owner: "when I ask for 2026 it shows tons of data from 2025").** `tagOlder` in
`shared/bankReconFilter.js` marks `older: true` on every open bank / book line dated before `from` and every open cheque whose
cheque date is before `from` (still open as of `to`, so still in the summary) and sets `older` = `{ count, total, sections }`.
`older=hide` is a filter (label "רק תנועות מהתקופה"); without it the JSON keeps the rows, the HTML page starts with them hidden
(a grey box names them, a button "הצג גם תנועות מלפני התקופה" shows them), the Excel marks them in a "לפני התקופה" column, and
Joya's calc sends `older=hide` unless the user asks for everything open (`older: "show"`).
**Filters (2026-11-13, owner: "filter by supplier, by the type of movement (cheque…) and by a name; the API should do
it, to save AI tokens when the report is big").** `shared/bankReconFilter.js`, the same on `/admin/bank-recon/report`:
`kind=` one or more of `cheque, transfer, card, direct_debit, deposit, fee, authorities, salary, other` (every row gets a
`kind`: a bank line from its text — "שיק", "העברה", "עמ'", the card companies, "מע"מ"…, a debit with no known word =
`direct_debit`; a book line from its cheque flag, its text and the counter account's group — a supplier paid without a
cheque counts as `transfer`); `party=` the supplier / payee / counter account (the account key — it also matches that account's name on the bank side
and in the cheques — or a part of the name; quotes, dots and בע"מ do not matter; a bank line without a payee is matched by its text); `q=` any text (details,
description, payee, counter account, references, cheque number); `amount=` one exact amount (either sign); `sections=`
only these sections. The sections keep only the matching rows; **the `summary` is always for the whole account**;
`filter` = `{ kinds, party, q, amount, sections, active, label }` (`label` = one Hebrew line, also in `meta.filter`),
`filtered.sections[name]` = `{ count, total, of, ofTotal, omitted? }`, `facets.kinds` = the kinds of the whole report with
count and total (always), `facets.parties` (with `facets=1`: `[{ name, key, count, total, sections, bankOpen, bankOpenTotal }]` — `count` = the party's rows in the
whole report, `bankOpen` = its bank moves with no match in the books (section 1; the red number in the pickers); most rows first,
400 at most). The HTML shows the filter under the header, a "סוג" column (filterable) in sections 1 and 2 and "N מתוך M"
in the totals; the Excel's summary sheet lists the filter and the counts. `GET /finance/bank/report/facets?company&account&from&to`
→ `{ data: { kinds, parties }, meta }` for the pickers of Joya's page (the admin page takes them from the report itself).
Tests: `node --test scripts/test_bank_recon_filter.js` (no DB), the filter test in `scripts/test_bank_recon.js`.

### `GET /finance/bank/missing?company=[&account=][&from=][&to=]` and `POST /finance/bank/missing/export`

The "bank moves missing from our books" tool of Joya HQ (page `/accounting/bank-missing`, owner 2026-12-25: "two boxes side by side —
on the right every bank move without a match number: date, entity, card, reference, sum, a checkbox; a click fills the left box with
the book moves that are candidates; no candidate → tick the line; export the ticked lines as Hashavshevet moves, the automatic
reconciliation matches them"). `admin/server/modules/bankMissing.js` over the report of `/bank/report` (same `company`, `account`,
`from`, `to` defaults), rules in `shared/bankMissingMatch.js` (pure). Not a JSON envelope with warnings: `{ data, meta: { company,
account, from, to, count, rules } }`. `data`: `company`, `account`, `from`, `to`, `dataUpTo`, `lastSync`, `employees`, `rules` =
`{ amountPct: 5, days: 14, minRefDigits: 3 }`, `summary` = `{ bank, bankTotal, book, strong, weak, none, noCard, olderLeftOut,
noiseLeftOut, bookOpen, chequesOpen }`, `bank` = the report's section-1 lines dated in the period (`older` and `noise` rows left
out) with the payee, the picture and the card of `/bank/open` plus `candidates` (best first), `candidateCount` and `best` (= the first
candidate's `match`), `book` = the open book side the candidates come from: section 2 and the open cheques of 3ב / 3ג as book lines
(`kind: "cheque"`, reference = the cheque number, date = the cheque's date). **A candidate** must have the same sign and a sum
identical or within ±5% of the bank line's, and a date within ±14 days; the same card (`card`) and the same reference, or a book
reference / אסמכתא 2 of 3+ digits inside the bank reference (`reference: { how: same | part, field }`), are strengths — `match` =
`{ score, card, cardShared, reference, amount: { how, diff, pct }, days, why: [card | card_shared | reference | reference_part |
amount | amount_close | same_day | days], strong }`; `strong` = a card or a reference agrees. The one employees card on both sides is
only `card_shared` (weak), because every employee sits on it. `POST /bank/missing/export` (JSON body or a form field `payload`): `{
company, account, from, to, ids: [bankLineId], cards: { bankLineId: accountKey }, format: "xlsx" | "movein" }` → the Hashavshevet
import file (`hashavshevetMoves.js`, the same formats as the 3ג export): one journal move per bank line — money out = debit the card,
credit the bank account; money in = debit the bank, credit the card; reference = the bank line's reference digits, both dates = the
bank day, details = the bank text, DET2 = the payee — so Hashavshevet's automatic bank reconciliation pairs the move with the bank
line. `cards` lets the user type the card of a line that has none (or replace a guessed one); a line still without a card, a card
equal to the bank account, a 0 amount and an id that is not an open bank line of the period are skipped (header `X-Skipped`, JSON).
Only open bank lines of the period can be exported. movein.dat refuses a reference longer than 5 digits (a bank transfer's reference
usually is) — the page says to take the Excel then. On the local copy, 2026 as of 2026-11-07: 275 open bank lines, 8 with a strong
candidate, 39 with a weak one, 228 with none, 56 without a card; 6.4 s. Tests: `node --test scripts/test_bank_missing.js` (no DB).

### `GET /finance/invoices?company=&from=&to=[&side=customer|supplier][&account=][&q=][&type=invoice|credit][&includeUnposted=1][&limit=][&offset=]`

Use case 16: "all income invoices from X in the last year". Entries of the customer invoice types (`side=customer`,
the default). A credit note is minus. `amount` includes VAT. Posted and dated in 2026 until October: 129 documents
(128 of fiscal year 2026, and one dated 2026 that hash-sync keeps in year 2024), 14.6 million.

**`side=supplier` (owner 2026-11-09: "the invoices that are in the books — only in the books").** The supplier invoice
types (`ח18`, `תצ`, `ת23`, `חק`, `ת`); the supplier is the credit account, the expense account is the debit side
(`expenseAccount`, `expenseName`, `expenseGroup`); `kind` = `supplier`; `supplierName`. A supplier credit note is an
entry of the same types with a minus amount (`type` = `credit`, 102 of 2,756 in 2026; `type=credit` / `type=invoice`
filter by the sign). `docNumber` = `reference2`, else `reference` — Hashavshevet keeps the invoice number's last digits
there. 2026 until 2026-11-07: 2,756 entries, 9.38 million. `q` also searches `details`.

**Dates (both sides).** `date` = Hashavshevet's ValueDate (the invoice's date), **`entryDate`** = IssueDate (the day the
bookkeeper entered it — "תאריך הזנה"; on 2,744 of 2,774 supplier invoices of 2026 it differs from the date), `dueDate` =
DueDate (= the date on all but 3), `thirdDate` = DatF3. Also `batch` (the batch number) and `details`. `meta.dates`
repeats this.

Many of these are monthly register entries, not invoices to a real customer. `kind` shows which: `register` for
accounts in group 210, and `customer` for the others.

```json
{ "year": 2026, "transId": 11792, "docNumber": 50093, "date": "2026-05-12", "dueDate": "2026-05-12", "kind": "customer", "accountKey": "200033",
  "customerName": "פייזר פרמצבטיקה ישראל בע\"מ", "type": "invoice", "typeCode": "ע", "amount": 1223.66, "posted": true, "description": null, "documentId": 32, "allocationNumber": null }
```

(Real entry.) `documents` has only 65 rows, so most invoices have no item lines. `meta.amount` is the total of the selection.

### `GET /finance/statement?company=&account=|q=[&from=][&to=]`

Use cases 16, 17. One customer or supplier: `account` (with `side`), `invoices`, `credits`, `payments`, `others`,
`openItems` (with `ageDays`, `bucket`, `unapplied`, `residual`), `balance`, `openingBalance` (with `from`), `totals`
and `buckets`. Plus = owed, as in `/aging`. `to` is also the `asOf` of the open items.

| `kind` | Rule |
|---|---|
| `invoice` | An entry type of the invoice list (suppliers: `ח18`, `תצ`, `ת23`, `חק`, `ת`; customers: `ע`) |
| `credit` | A customer credit note (`חז`) |
| `other` | A line on the invoice side without an invoice type (the register's monthly income entries, `הוצ'` entries without a type) |
| `payment` | Every other line |

The accountant should confirm this rule. `meta.method` is as in `/aging`. An account that is neither a customer nor a
supplier gets `side: "other"` and no open items.

### `GET /finance/cheques?company=[&state=future|due|cleared|not_cleared|returned][&account=][&number=][&from=][&to=][&limit=][&offset=]`

Use case 18. Source: `cheques`, linked to `journal_entries.cheque_id`. `from`/`to` filter the due date. `number` = one
cheque number or several, comma-separated (the cheque's `reference`); `meta.number` repeats it.

`cheques.status` can't be used: all 1,665 rows have the value 3. So the state is worked out:

| State | Rule | Today |
|---|---|---|
| `future` | `due_date` is after today | 297 cheques, 2,533,338.65 |
| `cleared` | The cheque's entry has a line on the bank account with a row in `bank_matches` | 1,242 cheques, 7,095,769.32 |
| `not_cleared` | Due, with no bank match | 126 cheques, 438,503.05 |
| `due` | `cleared` + `not_cleared` (a filter, not a state) | |
| `returned` | **Not available.** The accountant must say how a returned cheque is recorded. | `meta.notAvailable` |

All 1,665 cheques link to an entry. `meta.totals` counts every state regardless of the filter.

```json
{ "chequeId": 1445, "year": 2026, "account": "500201", "accountName": "אלון הרשקו עו\"ד", "payee": "אלון הרשקו עו\"ד", "amount": 4720, "paid": 4720, "deducted": 0,
  "dueDate": "2026-11-08", "issueDate": null, "originalDate": "2026-09-08", "reference": 17034, "bankAccount": "110011", "entry": { "year": 2026, "transId": 15516 }, "state": "future" }
```

### `GET /finance/cheques/priority?company=[&cheque=][&q=][&supplierAccount=][&amount=][&from=][&to=][&dateField=chequeDate|payDate][&limit=][&offset=]`

Use case 18, the history. Pasta Lina wrote its cheques in **Priority** before Hashavshevet (April 2025 – March 2026; the
cheques module of Hashavshevet starts 2025-10-09). The owner's export of every Priority cheque is a constant file —
`scripts/data/priority-cheque.xlsx` → `node scripts/priority_cheques_import.js` → `shared/priority_cheques.json` (2,678
payments = cheques, 10 without a number; one record per payment with the invoice `lines` it paid; nothing updates it).
Not the finance DB: `admin/server/modules/priorityCheques.js` reads the JSON. Only the company whose Allegro key is the
file's `company` (`pastaLina`) has rows; another company gets `data: []` and a note.

Filters combine: `cheque` = cheque number(s), comma-separated; `q` = part of the supplier name, the details or an invoice
number; `supplierAccount` = the Priority supplier account; `amount` = the amount on the cheque (`net`) or before
withholding (`amount`), ±0.01; `from`/`to` on `dateField` (`chequeDate` = the date written on the cheque, default;
`payDate` = the day it was made in Priority) — no range limit, the file is small. `meta.totals` = `{ count, amount,
withholding, net }` over every match; `meta.source` = the file's header (company, builtAt, payDates, chequeDates, count,
net). On the local copy 1,002 of the 1,398 bank cheque lines that Hashavshevet does not know are in this file (2026-11-11).

```json
{ "payment": "CH25000351", "cheque": 10337, "payDate": "2025-06-03", "chequeDate": "2025-07-03", "bankAccount": "102-1", "currency": "ש\"ח",
  "supplierAccount": "200076", "supplier": "שיווק א.א עפולה צ.א בע\"מ", "amount": 14389, "withholdingPct": 0, "withholding": 0, "net": 14389,
  "details": "חש. ספק מרכזת", "lines": [ { "internal": "GI25000164", "invoice": "9473", "invoiceDate": "2025-04-29", "details": "חש. ספק מרכזת", "amount": 2546, "withholding": 0, "net": 2546 }, … ] }
```

`amount` is before withholding tax, `net` is what is written on the cheque (`amount − withholding`); a payment with
several rows in Priority has its rows in `lines` (a minus line is a credit taken off). A cheque number can appear
twice (10777 was written to two payees). Test: `node --test scripts/test_priority_cheques.js` (no database).

### `GET /finance/cheques/all?company=[&source=hashavshevet|priority|both|archive][&state=future|cleared|not_cleared][&from=][&to=][&limit=][&offset=]`

Owner 2026-11-11: "merge the Priority and Hashavshevet cheques into one table". Every cheque of the company, one row
each, by due date (`admin/server/modules/chequesAll.js`, `mergeCheques`): the rows of `/cheques` (`source`
`hashavshevet`) and the Priority file (`priority`). The same number AND amount (±0.01) on both sides is one row
(`both`: Hashavshevet's fields plus Priority's `supplierAccount`, `priorityPayment`, `grossAmount`, `withholding`,
`invoices`); the same number with another amount stays two rows. On the local copy the two never meet (Hashavshevet's
numbers start at 15917): 1,665 + 2,678 = 4,343 rows. `bankDate` = the day the bank paid it (the first cheque line with
that number and amount) and `bankSource` = where that comes from: `hashavshevet` (Hashavshevet's bank page), `bank_file`
(the uploaded bank file / the bank site update — `bank_transactions`, which runs ahead of Hashavshevet's page) or `archive`
(only the scanned picture in the Drive archive says the bank paid it; owner 2026-12-04, after a bank update some cheques
showed the picture without "נפרע"); null = not paid as far as we know. A Priority-only cheque is `cleared` when the bank
paid it, else `future` / `not_cleared` by its date; a Hashavshevet cheque keeps the books' own `state`. `from`/`to` filter `dueDate` (no range limit). **The cheque archive** (2026-11-16, `/cheques/archive`)
joins by the same key: a scanned cheque of a known row adds `imageId` / `image` to it; a scanned cheque in NEITHER source is a
row of its own (`source` `archive`: the bank paid it — `state` `cleared`, `dueDate` = `bankDate` = the bank day, the only date
the archive has; `payee` = the archive's confirmed name with `payeeSource` = where the archive got it, or `payeeGuess`). On the
local copy 2026-11-16: 1,665 + 2,678 + 462 archive-only = 4,805 rows, 1,343 with a picture. `meta.counts` = `{ total, hashavshevet,
priority, both, archive, bankPaid, withImage }`, `meta.totals` = `{ amount, future, cleared, not_cleared }` over every cheque,
`meta.archive` = `{ folder, count, modifiedTime[, error] }` (null when the company has no archive). Joya HQ
keeps this table as a **fixed Google Sheet** in the owner's Drive folder, rebuilt on demand (hq README → "Fixed files in Drive").

```json
{ "source": "priority", "cheque": 10337, "payee": "שיווק א.א עפולה צ.א בע\"מ", "amount": 14389, "dueDate": "2025-07-03", "issueDate": "2025-06-03", "state": "cleared",
  "bankDate": "2025-07-03", "bankSource": "hashavshevet", "account": null, "accountName": null, "chequeId": null, "supplierAccount": "200076", "priorityPayment": "CH25000351",
  "grossAmount": 14389, "withholding": 0, "invoices": "9473, 9100, 8528, 8156", "details": "חש. ספק מרכזת" }
```

### `GET /finance/cheques/archive?company=[&number=][&q=][&amount=][&books=in|missing][&named=1|0][&from=][&to=][&limit=][&offset=]`

Owner 2026-11-16: "load the index.json from the cheques folder in the Drive and use it to extract names wherever needed to
reduce the 'לא נמצא בחשבשבת' cases". **The cheque archive** = the Drive folder the owner's machine fills from the Bank Hapoalim
site (memory `bank-cheque-images`): the scanned front of every cheque the bank paid since May 2025, filed per payee, with an
`index.json` per company (`<root>/<company folder>/index.json`, rows: `rowId`, `date` = the bank day, `reference` = the cheque
number, `amount` (minus = money out), `payee`, `payeeSource`, `payeeGuess`, `party_folder`, `files.front`). Where the books and
Priority had no name, the payee was READ FROM THE PICTURE (`payeeSource` `image` / `image_handwriting`: 336 of 1,358 on
2026-11-16; 17 unsure readings in `payeeGuess`, 7 with nothing). `admin/server/modules/chequeArchive.js` reads the index with
the invoice agent's Google login (the same files as `/invoices/drive-check`; `CHEQUE_ARCHIVE_FOLDER` = the root folder id,
default the owner's folder), 5 minutes in memory, nothing stored, nothing written. The company is found by its folder name
(`shared/finance_map.json` → `chequeArchive.folder`); a company without one gets `data: []` and `meta.archive` null. Drive down
→ `data: []` with `meta.archive.error` (the report and the lookups then work without the archive).

Filters combine: `number` = cheque number(s); `q` = part of the payee, the guess or the folder; `amount` = one or several amounts
(±0.01); `from`/`to` on the bank day (no range limit); `named=1` / `named=0` = with / without a confirmed name; `books` =
`in` (Hashavshevet knows the cheque today — its cheques module or a journal entry with that number and amount) or `missing`
(**the bookkeeper's work list**: the cheques still to enter, each with name, amount, bank day and the picture). Row: `cheque`,
`date`, `amount`, `payee`, `payeeSource` (`image` | `image_handwriting` | `priority` | `journal` | `cheques` = where the archive got the
name when it was filed; `none`), `fromImage`, `payeeGuess`, `partyFolder`, `imageId`, `image` (the Drive link), `reviewed`, `rowId`,
`inBooks`, `booksPayee` / `booksSource` (what Hashavshevet says now), `account` = the company account with exactly that name, if
one. `meta.totals` = `{ count, amount, inBooks, named, guess, unnamed }` over the selection, `meta.counts` = the whole archive
(`total, named, fromImage, guess, unnamed, withImage, bySource`), `meta.archive` = `{ folder, count, modifiedTime[, error] }`. On the
local copy 2026-11-16: 1,358 rows, 117 in the books, 1,241 to enter.

```json
{ "cheque": 11106, "date": "2025-07-27", "amount": 3639, "payee": "ציונוב מעיין", "payeeSource": "image_handwriting", "fromImage": true, "payeeGuess": null,
  "partyFolder": "ציונוב מעיין", "imageId": "1c1bBi…", "image": "https://drive.google.com/file/d/1c1bBi…/view", "reviewed": "image", "rowId": 1173,
  "inBooks": false, "booksPayee": null, "booksSource": null, "account": null }
```

### `GET /finance/cheques/image/:id`

The picture of a scanned cheque (`imageId` of the archive rows and of the bank lines), streamed from Drive with the agent's
login — so a Joya user needs no Drive sharing (Joya proxies it at `/api/joya/finance/cheque-image/:id`; the admin report page
has its own `/admin/bank-recon/cheque-image/:id`). Not a JSON envelope: `image/jpeg` (or the file's type), `Cache-Control`
private one day; an id that is not in the archive's index → 404 (no other Drive file can be fetched through it). The report HTML
links the 📷 to the relative `cheque-image/<id>`, which lands on the right route on both pages.

### `GET /finance/vat?company=&from=&to=[&includeUnposted=1]`

Use case 19. Per month, from the books: `salesVat` (credit on `400001`), `inputVat` (debit on `400002`), `assetVat`
(debit on `400003`), `toPay = salesVat − inputVat − assetVat`, and the movement of the settlement account `400004`.

```json
{ "month": "2026-08", "salesVat": 313322.28, "inputVat": 145856.18, "assetVat": 0, "settlement": { "debit": 108031, "credit": 0 }, "toPay": 167466.10 }
```

(Real figures: sales VAT is 18% of the month's income.) `meta.totals` and `meta.balancesAtTo` (the four accounts' balances
at `to`) are always there.

### `GET /finance/vat/issues?company=[&from=][&to=]`

The 874 runs in `vat_lines`: per run (`issueId`) its period, line count, total and a breakdown by record type.
**Not ready for a VAT check:**

- 34 runs exist, and the same period can have up to 6 runs with different totals (January 2026: 817,359 to 975,394). Only the last run of a period should count, and the accountant must confirm this.
- The first check didn't match. January 2026 income of 1,555,299 at 18% is about 280,000, but the runs for January show 525,228–628,315 in record types `L` + `S`.
- The meaning of record types `K`, `L`, `S`, `T` and `Z` must be confirmed.

### `GET /finance/withholding?company=[&from=][&to=][&expiring=60][&account=]`

Use case 20. `data.deductions`: the payment entries of type `0` to supplier accounts, per supplier: `payments`, `paid`
(the debit on the supplier), `deducted` (the credit on `410001` inside those entries), `deductedPct`. The same entry type
to other accounts (salaries to `450001 עובד`) is counted apart in `meta.otherPayments`. `data.certificates`: suppliers
with a certificate (`deductionPct`, `validTo`, `certificate` = `valid` / `expiring` within `expiring` days / `expired`);
`data.noCertificate` counts the rest.

Of the 253 supplier accounts: 118 have a date before the year 2000, which is an empty default (`none`); the others end
between March 2026 and March 2027. In 2026, 7 suppliers had tax deducted (1% to 5%).

### `GET /finance/allocation-numbers?company=&from=&to=[&minAmount=][&missingOnly=1][&account=][&limit=][&offset=]`

Use case 21. Posted supplier invoices with their allocation number (`tax_alloc_number`): `status` = `ok` (5 digits or
more), `missing` (empty or 0) or `suspect` (anything else), `threshold` (the legal limit on that date from
`allocationNumber.thresholds`; `minAmount` replaces it) and `required` (amount at or over the limit). Without
`minAmount`, the list holds the required invoices and every invoice that has a value; `missingOnly=1` keeps the ones
without a real number. `meta.counts` counts everything in the range.

Of the filled values, only 294 posted supplier invoices (317 entries of all kinds) look like a real number. The
accountant must say what the others are (1,911 are the value `0`). The limits in `finance_map.json` (25,000 from May
2024, 20,000 from 2025, 10,000 from 2026) are **not confirmed** (`meta.thresholdsConfirmed`).

### `GET /finance/invoices/duplicates?company=&from=&to=[&side=supplier|customer][&dateField=date|entryDate][&all=1][&minCount=][&q=][&includeUnposted=1][&limit=][&offset=]`

Use case 28 (owner 2026-12-26: "an API that pulls the invoices distinct and non-distinct from Hashavshevet with the count — so we
know which invoice was inserted more than once and how many times"). The entries of the invoice types of the side (`supplier`, the
default: `ח18`, `תצ`, `ת23`, `חק`; `customer`: `ע` + `חז`) in the period are grouped into DOCUMENTS: the same party account + the
same document number (`reference2`, else `reference`; a document with no number is keyed by its date) + the same amount. One row
per document: `accountKey`, `partyName`, `docNumber`, `amount` (with VAT), `count` = how many entries hold it, `dates` and
`entryDates` of every entry, `transIds`, `batches`, `types`, `allocationNumbers`, `unposted`, `total` = amount × count, `extra` =
amount × (count − 1) (the amount entered too many times), `sameDay` (every entry has the same date), `description`. By default only
the documents entered more than once (`minCount` 2), biggest `extra` first; `all=1` lists every distinct document with its count.
`dateField=entryDate` takes the period on the day the entries were keyed in (IssueDate — "הוזנו באוקטובר") instead of the invoice
date. `meta.totals`: `entries` (all entries), `distinct` (documents) and `distinctAmount`, `amount` (all entries), `duplicated`
(documents with count > 1), `extraEntries`, `extraAmount`. October 2026 on the production copy (2026-12-26): 30 documents entered
more than once, 31 extra entries, 317,598 extra (one invoice three times) — all pairs keyed in on the same day.

### `GET /finance/invoices/drive-check?company=[&from=][&to=][&direction=all|expense|income][&status=][&q=][&flag=1|0][&recheck=1][&unmatchedLimit=][&limit=][&offset=]`

Use case 25 (owner 2026-11-08). In Joya this is the first **channel** of the question "which invoices are not booked yet" (calc `missing_invoices`, one part of the answer per channel; more channels will follow). The **invoice agent** (`invoice-agent/`) files every invoice that reaches the
accountant's mailbox in her Google Drive, one `index.json` per company (`Invoices/<company>/index.json`: number,
party, tax ids, total with VAT, date, allocation number, Drive file id). This endpoint reads that index **through the
Google Drive API with the agent's own login** (`admin/server/modules/invoiceDrive.js`; settings `INVOICE_DRIVE_CREDENTIALS`,
`INVOICE_DRIVE_TOKEN`, `INVOICE_DRIVE_ROOT`; scope `drive.file`, so only what the agent created is visible), compares
each invoice with the books (`shared/invoiceMatch.js`) and **writes the result back into the index row** as `books`
(`matched: true|false`, `status`, the book entry's year, transId, date, amount, reference, allocation number, the check
time and the books' date) — unless `flag=0`. The agent keeps these flags when it files new invoices.

`from`–`to` are **invoice dates** (default: 1 January of this year to today). The company's Drive folder is
`drive.folder` / `drive.taxId` of `shared/finance_map.json` (section 5).

Match rules (`drive` block of the finance map: `tolerance` 0.05 ₪, `days` 45 = the window tried first, `recentDays` 21; not confirmed):

| `status` | Meaning |
|---|---|
| `booked` | An entry of the invoice types on the party's account (the account whose ח.פ. is the invoice's party tax id) with the same total (with VAT, sign ignored: a credit note is minus) within `days` of the invoice date. Several fit → the one whose reference ends with the invoice number (Hashavshevet keeps the last digits in `reference2`), then the nearest date. The date alone never makes an invoice "missing" (owner 2026-11-08): an entry with that total booked **later, with any delay**, also counts when the reference confirms the number, or when the amount is a one-off (one such invoice of the party in Drive, one such entry on the account); an entry dated before the invoice is never it, unless the reference carries its number. A recurring amount (rent, a monthly fee) stays inside the window — on real data the unlimited match took January's rent entry for September's missing invoice and hid the gap. |
| `amount_differs` | The invoice number is on the account with another total. |
| `pending` | Not found, and the invoice is dated in the last `recentDays` days of the books (`dataUpTo`): probably not entered yet. |
| `not_booked` | Not found, older than that: missing in the books. |
| `no_account` | No account in Hashavshevet carries the party's tax id (also when the agent read our own company as the party). |

One entry serves one invoice. An invoice flagged `booked` before keeps its entry (`recheck=1` matches everything again).

Rows (`data`, sorted not_booked → amount_differs → pending → no_account → booked, newest first; filter with `status`
= one or several, `direction`, `q` = part of the party name or the number):

```json
{ "number": "94879045", "date": "2026-08-31", "direction": "expense", "docType": "tax_invoice", "party": "דורגז החדשה בע״מ", "partyTaxId": "512293200",
  "total": 6219.31, "currency": "ILS", "allocationNumber": "20260915084915690", "driveFileId": "1aB…", "file": "expense/דורגז החדשה בע״מ/94879045.pdf",
  "status": "booked", "how": "amount, date and number", "account": { "accountKey": "500040", "name": "דורגז החדשה בע\"מ" },
  "entry": { "year": 2026, "transId": 17660, "type": "ח18", "posted": true, "date": "2026-08-31", "amount": 6219.31, "reference": 9045, "allocationNumber": "258085172" },
  "flaggedBefore": null }
```

`meta`: `counts` and `totals` per status over **every** Drive invoice of the period (`driveInvoices`), `booksUpTo`,
`driveUpdatedAt`, `flagged` (rows written to Drive now), `rules`, `statuses` (the meanings), `unmatchedFolder` (the
agent's `_unmatched` folder: invoices of no company of ours) and `booksWithoutDocument` — the other side: invoice-type
entries of the period that no Drive invoice matched (`count`, `amount`, the first `unmatchedLimit` rows per side).
Pasta Lina, 2026 to 2026-11-08: 567 Drive invoices — 369 booked, 35 pending, 140 not booked, 23 without an account;
2,414 supplier entries of the books have no Drive document (the agent only sees what reaches the mailbox, since
2026-01-01, and it started on 2026-11-05).

Production: the files are `/home/twit/.secrets/invoice-drive/{credentials,token}.json` (the admin service runs as user `twit`, so `/root` is not readable to it), set in the root `.env` (deployed 2026-11-08). Errors: `503 drive_unavailable` when the two Google files are missing or unreadable on the server; `404 not_found` when the company
has no Drive folder. The admin runs this check for every company with a `drive` block **daily at 06:45**
(`INVOICE_DRIVE_AUTO=1`, `driveCheckAll` in `server.js`), so the flags in Drive stay current. Pure rules test:
`node --test scripts/test_invoice_match.js`.

### `GET /finance/invoices/tracking?company=[&from=][&to=][&party=][&q=][&limit=][&offset=]`

Supplier invoice tracking (owner 2026-12-03, Joya's page `/invoices/tracking`): the supplier (expense) invoices the invoice agent
filed in Drive for the company, against the supplier-invoice entries of the books, side by side. `from` / `to` are the invoice
dates (default this year to today). `data` = the matched pairs `{ drive, books, how }` (paged by `limit` / `offset`); `meta.driveOnly`
= the Drive invoices with no entry, `meta.booksOnly` = the entries of the period with no Drive file (whole lists), `meta.summary` =
counts and sums (`drive`, `books`, `matched` with `byHow`, `driveOnly`, `booksOnly`). Each side carries `number`, `allocationNumber`,
`date`, `total`; the Drive side also `party`, `driveFileId`, `file`, `fileUrl`; the books side `number` = **אסמכתא 2** (`reference2`),
else אסמכתא 1, plus `reference`, `reference2`, `supplier`, `accountKey`, `year`, `transId`, `type`, `posted`. The match
(`shared/invoiceTracking.js`, the owner's rule): **1.** the same allocation number (6+ digits) on both sides (`how` `allocation`);
**2.** else the number — at least the 3 last digits equal — AND the same date AND the same sum within `tolerance` (0.05;
`how` `number`). Every entry pairs once. `party` narrows both sides to that supplier name; `q` filters by a name, an invoice number
or an allocation number after the match (`meta.filtered`). Nothing is written to Drive. 503 `drive_unavailable` without the
agent's Google login. On the local copy, 2026: 1,025 Drive invoices, 794 matched (79 by the allocation number), 231 in Drive only,
1,980 book entries without a Drive file. Test `scripts/test_invoice_tracking.js` (no DB).

### `GET /finance/invoices/drive-latest[?limit=][&days=][&since=][&until=][&company=][&direction=expense|income][&mailbox=][&unmatched=only|hide][&q=][&fresh=1]`

Added 2026-11-22 (owner: "I want to see the latest invoices it found — not the date of creation"). The invoices the
invoice agent filed in Drive, **newest FOUND first**: sorted by `filed_at` (the time the agent filed the invoice), never
by the date printed on the invoice. It takes **no `company`** and reads no books: the rows come from the agent's
`index.json` files alone (`admin/server/modules/invoiceDrive.js` `listAllIndexes`, rules `shared/invoiceLatest.js`,
5-minute cache, `fresh=1` reads again).

It covers every folder the agent files into: the main `Invoices` folder in the accountant's Drive (the restaurant
companies and `_unmatched`) and the extra folders of `INVOICE_DRIVE_EXTRA_FOLDERS` (`name:folderId, …`; default
`owner` = the owner's own Drive folder for his other companies, shared with the agent's login). An extra folder that
cannot be read is named in `meta.errors`; the rest still answer.

| Parameter | Meaning |
|---|---|
| `limit` | how many of the newest (default 20, 1–the API maximum). With `since` / `until` / `days`, every row of those days is returned |
| `days` | found in the last N days, today included |
| `since`, `until` | found days, `YYYY-MM-DD`, **Israel time** |
| `company` | part of our company's name (the folder name; spaces, hyphens and quotes do not matter) |
| `direction` | `expense` or `income` |
| `mailbox` | `main` = the accountant's mailbox, or the address of another mailbox |
| `unmatched` | `only` = the invoices of no company of ours, `hide` = without them |
| `q` | part of the supplier / customer name, or of the invoice number |

Each row: `foundAt` (UTC), `foundLocal` (Israel time, `YYYY-MM-DD HH:mm`), `company` (null when `unmatched`), `target`
(`main` / `owner`), `direction`, `party` (the supplier for an expense, the customer for an income), `partyTaxId`,
`issuedTo`, `number`, `docType`, `total`, `currency`, `date` (the invoice date), `allocationNumber`, `mailbox`, `books`
(the status of the last match with Hashavshevet, when one was made), `driveFileId`, `fileUrl`.
`meta`: `total` (rows that match), `shown`, `lastFoundAt`, `byDay` (the last 10 found days with a count), `allInvoices`,
`mailboxes` (rows per mailbox), `folders` (every folder with its row count). Errors: `503 drive_unavailable` without the
agent's Google files, `400 bad_request`. Tests: `node --test scripts/test_invoice_latest.js` (no Drive, no DB),
`scripts/test_finance_api.js`. Joya calc `latest_invoices`.

### `GET /finance/invoices/drive[?company=][&direction=expense|income][&party=][&number=][&q=][&from=][&to=][&unmatched=only|hide][&limit=][&offset=][&fresh=1]` and `GET /finance/invoices/drive/file/:id[?download=1]`

Added 2026-12-03 (owner: "make sure the HQ has access to the invoices folder of Pastalina, understands the structure and
is able to navigate"). The invoice agent's archive as the folder tree it keeps —
`<root>/<our company>/<expense | income>/<supplier or customer>/<invoice number>.pdf` — built from the agent's
`index.json` files (`admin/server/modules/invoiceDrive.js` `listAllIndexes`, rules `shared/invoiceArchive.js`,
5-minute cache). It takes **no `company`** parameter of the books: the Drive folder name is the key, and every folder the
agent files into is covered (the restaurant companies in the accountant's `Invoices` folder, the owner's other companies
in his own folder, `_unmatched`). Nothing is read from the books; the only Hashavshevet fact is the `books` flag the
daily `/invoices/drive-check` wrote into the row.

The **level** follows the parameters: nothing → `companies`; a `company` → `parties`; a `party`, a `number` or `q` →
`invoices`. `data` = the invoice files that match (newest invoice date first, paged by `limit` / `offset`);
`meta.companies` = every company that still has rows (`invoices`, `total` in ₪, `totals` per currency, `from` / `to` =
first and last invoice date, `lastFound` = when the agent last filed one, `sameNumber` / `notBooked` / `unverified`
counts, and `expense` / `income` each with its `parties` count and the same sums); `meta.parties` (levels parties and
invoices) = one row per company × direction × party with the same sums; `meta.structure` = the folder tree in words;
`meta.pageChecks` = what each `pageCheck` value means; `meta.folders` = every index folder with its row count.

| Parameter | Meaning |
|---|---|
| `company` | part of our company's name — the folder name (spaces, hyphens and quotes do not matter); `_unmatched` for the unmatched folder |
| `direction` | `expense` = invoices suppliers sent us, `income` = invoices we issued |
| `party` | part of the supplier / customer name (the folder name or the name printed), or its tax id |
| `number` | an invoice number, exact; leading zeros do not matter when the number has 2+ digits |
| `q` | words: a party name, an invoice number or a file name |
| `from`, `to` | invoice dates, `YYYY-MM-DD` |
| `unmatched` | `only` / `hide` the `_unmatched` folder |

Each file row: `company` (null = unmatched), `target` (`main` / `owner`), `direction`, `party` (the folder), `partyName`
(as printed), `partyTaxId`, `ourName`, `number`, `docType`, `total`, `currency`, `date`, `allocationNumber`, `file` (the
path under the company folder), `fileName`, `ext`, `driveFileId`, `fileUrl` (the Drive link), `foundAt` / `foundLocal`,
`mailbox`, `books`, `pages` / `pageCount` / `pageCheck` (the pages of the source file it was cut from and how the number
on them was confirmed: `text` / `ocr` / `single` / `model` / `unverified`), `sameNumber`, `sourceFile`.

`GET /finance/invoices/drive/file/:id` streams the file itself (PDF or picture) — **only an id that is in one of the
indexes** is served, so a Joya user needs no Drive access and no other Drive file can be asked for. Inline by default
(the browser shows it), `download=1` = an attachment; `Content-Disposition` carries the file name. Errors: `503
drive_unavailable` without the agent's Google files, `404 not_found`, `400 bad_request`. Tests: `node --test
scripts/test_invoice_archive.js` (no Drive, no DB), `scripts/test_finance_api.js`. Joya: calc `drive_invoices`, page
`/invoices`, files at `/api/joya/invoices/file/:id`.

### `GET /finance/payroll-check?company=&month=[&branch=]`

Use case 22. Group 720 in the books against the payslip gross of the admin's labor data (`/labor/daily` → `gross`), per
branch, plus a "No branch" row. `payrollSource` is `saved`, `tabit` or `none`.

```json
{ "month": "2026-08", "branch": "5ff419934676f0fddabaef3a", "branchName": "רעננה", "books": 0, "payroll": 225226.68, "laborCost": 156122.26, "employees": 72,
  "difference": -225226.68, "differencePct": -100, "payrollSource": "saved" }
```

(Real figures: no salaries in the books in 2026.) `meta.booksByAccount` splits the books by salary account.

### `GET /finance/exceptions?company=[&type=][&from=][&to=][&limit=][&offset=]`

Use case 23. One list; each row has `type`. `from`/`to` default to the current year and apply to duplicates and missing
branches only.

| `type` | Rule | Found today |
|---|---|---|
| `unposted` | `status = 0` | 20 entries |
| `future_dated` | Posted, dated after today | 2 entries, 35,688 |
| `possible_duplicate` | Same accounts, amount and reference, posted, amount not 0 | 276 groups in 2026. This rule is too wide, so expect false alarms. |
| `missing_branch` | An expense line (groups 800, 720, 900) with branch `none` | 997 lines in 2026 |
| `wrong_account` | **No rule yet** | `meta.notAvailable`; the accountant must give the rules. |

`meta.counts` has the full count per type.

### `GET /finance/changes?company=&from=&to=[&account=][&kind=account|login|sync|vat_run][&limit=][&offset=]`

Use case 24. **The only endpoint that reads `source_rows`,** and it reads only the tables below. There is no general way
to read `source_rows`.

| `kind` | Source | Rows | What it shows |
|---|---|---|---|
| `account` | `AccItemsUpdateLog` | 2,775 | Field changes of accounts: `accountKey`, `field`, `oldValue`, `newValue`, `userId`, `userName` (from the `Users` table), `station` |
| `login` | `UsersLogDetails` | 557 | Probably logins to Hashavshevet: `loginName`, `result`, `station`. Not checked yet. |
| `vat_run` | `IssueLog` | 199 | Probably report runs: `text`, `documentId`. Not checked yet. |
| `sync` | `row_history` | From 6 November 2026 | What each night's sync changed, with a summary of the old row |

Hashavshevet doesn't log journal edits in these tables. `sync` shows them from now on, but only one change per day per
row, and it can't say who made it. `time` is the raw time value read as minutes after midnight (749 → 12:29); this is
not confirmed.

---

## 9. Errors and limits

The same errors as the Local Data API: `{ "error": { "code", "message" } }`.

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | A missing or wrong parameter, `from` after `to`, a range over the limit, `q` with several accounts on an endpoint that takes one |
| 403 | `forbidden` | Not from this machine |
| 404 | `not_found` | Unknown endpoint, company, account, branch or entry; `q` with no match |
| 500 | `internal_error` | Anything else (logged) |
| 503 | `finance_db_unavailable` | `allegro_finance` can't be reached, or its tables are missing |

- A date range can be up to 800 days, as in the Local Data API; `/branch-costs` and `/sales-vs-books` up to 400 days.
- Lists use `limit`/`offset` (default 500, maximum 5,000). `/ledger` works out `runningBalance` from the start of the account, not from `offset`.
- Data changes once a night, so Joya's 5-minute memory cache is safe. The API itself caches master data and the warning facts per company for 5 minutes.

---

## 10. Joya HQ side

Joya's own rules still apply (`hq/CLAUDE.md`). **Built on 2026-11-07** (`hq/src/services/finance.js`, 23 calculations,
`hq/README.md` → "The books"): in the existing הנהלת חשבונות area, for the chain admin only (decision 1). The list
below was the plan; what differs is noted.

- **Reading:** add finance functions to `src/services/source.js` only. Never save the answers in a `joya_*` table.
- **Numbers:** each answer comes from a calculation in `src/services/ai.js`, never from the model. Suggested calculations: `finance_status`, `pnl`, `cash_position`, `spending`, `aging`, `trial_balance`, `account_card`, `journal_search`, `bank_reconciliation`, `bank_open_items`, `customer_invoices`, `account_statement`, `cheques`, `vat_summary`, `withholding`, `exceptions`.
- **Warnings:** a calculation passes `meta.warnings` to the answer, and the prompt in `runner/hq-analyst.js` must say that a `high` warning appears beside the number. Then run `npm run eval`.
- **Display:** whole shekels, cut down, and a "סה"כ" row. Every text in both `*.he.js` and `*.en.js`.
- **Names:** a customer or supplier name goes through `q`. If `meta.ambiguous` comes back, Joya asks which one, or lists `meta.accounts`.
- **Scope:** the top-bar picker gives `company` and `branch`. Map the company key (`allegroKey` in `/companies`) in the calculation. A company with no finance data gets a clear "not loaded yet" answer.
- **Rights:** decision 1 (owner 2026-11-07): the chain admin only; `FINANCE_CALCS` in `hq/src/services/ai.js`. The
  accountant role keeps the register-vs-bank calculations only, until the owner opens the books to it.
- **Area:** no new area (owner 2026-11-07): the books live in הנהלת חשבונות, with 8 more suggested questions for the admin.
- **Tests:** add the finance shapes to `scripts/fake-allegro.mjs`, with made-up data.

---

## 11. Tests

`scripts/test_finance_api.js` (Node's own test runner, no extra package):

```bash
node --test scripts/test_finance_api.js
node --test --experimental-test-coverage scripts/test_finance_api.js     # with a line-coverage report
```

- **Part 1** tests the pure rules with made-up data and no database: dates and compare ranges, the four branch rules, open items (both methods, unapplied payments, partial matches), age buckets, cheque states, allocation limits and statuses, every warning rule, the error mapping and the pool settings.
- **Part 2** starts the router on a loopback port and calls **every endpoint, every parameter and every error path** against the finance database. It checks the access rules (proxy header, foreign `Host`), the response shapes, the readme's numbers, and the accounting invariants: debit = credit in the trial balance, opening + movement = closing, the ledger's running balance and its closing balance against the trial balance, months add up to the year, branches add up to the company, accounts add up to groups, open items tie to every balance, age buckets add up, matched = balance − open, VAT about 18% of income, counts between endpoints.
- **Databases:** the finance DB is `FINANCE_DB_*`, by default the local hash-sync target (`allegro_finance_dev`, read from `hash-sync/.env`). The three mixed endpoints (`/branch-costs`, `/sales-vs-books`, `/payroll-check`) also read the admin DB of the root `.env` (read only); `FINANCE_TEST_SKIP_MIXED=1` skips them. `FINANCE_TODAY=2026-11-07` fixes "today", so the counts that depend on it stay stable while the local copy is not refreshed.
- **Result on 2026-11-07:** 51 tests, all pass, in about 10 seconds. Line coverage of `financeApi.js` 99.8%, branch coverage 88.8%; `financePool.js` 95.4% (the SSL file branch is not run locally).

After a new hash-sync load, numbers in the test that quote the data (for example 758 open bank lines) can change. They
are the readme's numbers; update both together. The test expects the local copy's bank figures (145,338.11); against
production (`FINANCE_DB_HOST` of the droplet) those two checks would read 121,642.83.

The real admin server was also started once with the production settings (`ADMIN_PORT=3031`), and `/finance/companies`,
`/finance/status` and the Local Data API's `/branches` answered; a request with `X-Forwarded-For` got 403.

---

## 12. Open decisions

**The owner:**

1. **Who can see finance data?** Proposal: `admin` only. A `restMngr` sees nothing at first, because this data shows the whole company, salaries and debts.
2. **A new chat area?** The menu has three areas. Proposal: a fourth, כספים.
3. **Which accounts are group companies, loans or shareholders?** See `/intercompany`; the list in `finance_map.json` is marked unconfirmed.
4. **Sales source for use case 6:** Beecomm, as built. The page says Tabit.
5. **Is cost code 104 (גויה הרצליה) the Allegro branch הרצליה?** Mapped so, marked unconfirmed.
6. **A read-only MySQL user** on production: yes or no. Until then the API uses the admin's `DB_*` user.

**The accountant:**

1. Why is there no salary expense in 2026, and no monthly income entry after August 2026?
2. Why do suppliers show 13.96 million debit? Are there missing invoices, or were opening balances never entered?
3. How is a returned cheque recorded?
4. Which 874 run counts for a period, and what do the record types mean?
5. What are the 1,911 allocation values of `0` and the other short values?
6. Which accounts in group 800 count as food cost (`foodCostAccounts`)?
7. Is entry type `ת` a supplier invoice (as built)? What are the rules for "wrong account" and for real duplicates?
8. The legal limits for allocation numbers per date (`allocationNumber.thresholds`).
9. *(hash-sync, not the accountant)* On the local copy, bank line 3167 (23,695.28, 1 January 2026) exists in year 2024 and its old copy `999999999` left the source; production does not have this. Check the year rule of hash-sync before the next production sync.
