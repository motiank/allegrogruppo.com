# CLAUDE.md — allegrogruppo.com

The Allegro group's web systems. One repo, one root `package.json` (except `hq/`, `invoice-agent/` and `hash-sync/`), several separate services:

| Service | Folder | Port | Production |
|---|---|---|---|
| Order system (customer ordering sites) | `order_sys/` | 3020 | allegrogruppo.com |
| Admin (payroll, Beecomm, uploads, Local Data API) | `admin/` | 3021 | https://admin.allegrogruppo.com — `allegro-admin.service` |
| Events pages (SSR, read-only) | `events/` | 3023 | events.allegrogruppo.com |
| **Joya site** (the Joya restaurants' public site, React SSR, built 2026-12-08 from the old WordPress site) | `joya.co.il/` (root `package.json`; `npm run joyaDev` / `joya:build` / `joya`) | 3025 | droplet `joya-site.service` (user twit, `npm run joya`) + nginx `sites-available/joya.co.il` (joya.co.il, www) since 2026-12-08; HTTPS pending: the DNS still points to the old WordPress host (88.218.116.165) — after the owner moves the A records to 157.245.241.116 run `certbot --nginx -d joya.co.il -d www.joya.co.il` |
| **Joya HQ** (the restaurants' AI headquarters) | `hq/` (own `package.json`, AI runner `hq/runner/`) | 4300 | https://hq.allegrogruppo.com — `joya-hq.service` + `joya-runner.service` |
| Hashavshevet sync (SQL Server → MySQL `allegro_finance`, every company and year in one DB, no data dropped) | `hash-sync/` (own `package.json`; Windows install package: `npm run package:windows` → `dist/`, guide `windows/INSTALL.md`) | none (by hand so far; nightly Task Scheduler job on the Hashavshevet Windows server once the package is installed) | `allegro_finance` on the production MySQL server (loaded 2026-11-06, Pastalina 2025–2026); dev = local `allegro_finance_dev`; source = local SQL Server 2025 Express, DB `PastaLina`; passwords and tokens not copied |
| Invoice agent (Gmail invoices → Google Drive, `claude -p`, no API key) | `invoice-agent/` (own `package.json`) | none (cron job every 15 minutes on the owner's machine, not on the server) | live since 2026-11-05; Google project `allegro-invoice-agent` (owner motiank@gmail.com, published, unverified); main mailbox accountant@allegrogruppo.com; folder not in git |

Read the service's own docs first: `README.md` (repo), `local_api_readme.md` (the admin's Local Data API),
`events/README.md`, `joya.co.il/README.md`, `hq/CLAUDE.md` + `hq/README.md`, `invoice-agent/README.md`, `hash-sync/README.md`.

## Language rules (always follow)

The owner is a Hebrew speaker. In every response and document: clear, simple English (CEFR B1), common words, no
jargon or idioms; never change facts, dates, names, numbers or obligations; explain a needed technical term the
first time it appears.

## Rules

- JavaScript only, ES modules, JSX inside `.js` files (Vite + esbuild). No TypeScript, no Babel.
- **The root `.env` points at the PRODUCTION MySQL** (`allegro` DB on DigitalOcean). Any write to it is a production
  change — ask the owner first. Joya HQ develops against a local MySQL through `hq/.env.local`.
- Users and their rights live only in the root **`users.json`** (JSON files, not the DB — owner's decision). An admin with
  `"superAdmin": true` is the super admin (2026-12-05: moti): the only one who may instruct the Joya CEO to change the HQ's behaviour.
- Admin client changes go live only after the root `npm run build` (→ `dist/`); the server serves the prebuilt files.
- Payroll calculation changes must stay in sync between the UI (`admin/client/pages/Shifts.js`) and the export path
  (`payroll.js`, `tlush.js`, the Micpal/Shiklulit import files). Ask before implementing such a change.
- Do not strip Tabit's " - role" suffix from stored employee names blindly.
- The Local Data API (`/local-api/v1`) is loopback-only. Never add a reverse-proxy route to it.
- Commits: conventional (`feat(scope): …`, `fix(scope): …`). Commit only the files of your task — other work may be
  uncommitted in the same working copy.

## Production server

Droplet `ssh root@157.245.241.116`, repo `/root/dvlp/allegrogruppo.com`, branch `main` (pull with
`git pull --ff-only origin main`). Node 18.19. nginx + certbot. DNS is at Namecheap (the owner adds records).
The same droplet also runs the owner's tradewit services — leave those alone. Back up `dist/` before a root build
(`/root/allegro-dist-backup-*`). A root build needs the devDependencies (vite): on 2026-11-13 `npm run build` printed
`sh: 1: vite: not found` and left the old `dist/` — check the build's output, and run `npm install` first when that happens.

## Status (2026-10-24)

- `main` = `747f140`, deployed. It brought to production: the Upload files page, the Local Data API and a Beecomm
  fix (were on `feat/local-api`), and Joya HQ (`hq/`, moved here from the tradewit repo that day).
- **Open — production tables** (owner's permission needed; all `CREATE TABLE IF NOT EXISTS` / `INSERT IGNORE`):
  `scripts/utils/create_bcom_orders_table.sql` (only tables that do not exist yet), `hq/sql/add-joya.sql`. Until
  then Joya HQ login fails. (`file_uploads`, `tabit_shifts`, `bank_transactions` exist on prod — checked 2026-10-26.)
- **Open — admin work in progress, uncommitted** in the working copy: `GET /shifts/by-shift` (people and clock
  hours per date × shift × role from `tabit_shifts`; spec from the Joya side), and payroll edits in `Shifts.js`,
  `payroll.js`, `tlush.js`. Joya HQ already reads `/shifts/by-shift` (it says "not available yet" until it exists).
- **Tabit detailed reports come from the Tabit Shift API** (`admin/server/uploads/tabitShift.js`, the web app's
  internal calls — can change): daily 06:30 in the admin where `TABIT_SHIFT_AUTO=1` (server only), login
  `TABIT_SHIFT_*` in `.env`, branch → Tabit apps in `shared/restaurants.json` `tabit_shift` (Raanana = kitchen +
  floor, merged). By hand: `node scripts/tabit_shift_fetch.js --month YYYY-MM [--apply]` (dry run without
  `--apply`). Jul–Oct 2026 imported 2026-10-24. The Upload page still takes the Excel file.
  The same job saves the full report JSON in `tabit_shift_reports` (`tabit_shifts` has only clock pairs; table
  created on prod and filled Jul–Oct 2026 on 2026-10-24). **Shifts page, step 1**: the month dropdown lists the
  saved payroll months and the Tabit months. A saved month opens its payroll (step 4); a Tabit-only month becomes a
  new payroll (`/payroll/extract-tabit`, same calculation as the Excel: `extractEmployeesFromTabitReports` in
  `payroll-summary/payroll_summary.js`) → step 3. "Update from Tabit" (step 4) reads the month from Tabit again
  (`refresh`) and keeps the saved מפרעה (`keepSaved`; one person = the saved rows with one ID number). "New payroll
  from Excel files…" still goes to the step 2 upload. Test: `node scripts/test_payroll_tabit.js`.
- **Tabit Shift employee list** (2026-10-29): the same 06:30 job also reads `/api/employees/` of each Tabit app
  (`syncTabitShiftEmployees` in `payroll.js`) = the Shift loader without the Excel file: only ACTIVE people (the API
  also returns everyone who left, and Tabit reuses their clock ids); new → `shift_employees`, changed name → update,
  a CONFLICT is not applied (it waits for the Shift loader) and is logged; then the phones → `employees.phone`.
  By hand: `node scripts/tabit_shift_fetch.js --employees [--apply]`.
  **New employees → `employees` automatically** (2027-01-02, owner: "add a new employee to the employee table automatically when
  Tabit is updated"; his choices: the daily job, only people who PUNCHED, no schema change, a deactivated employee active in Tabit
  again is reactivated): the same 06:30 step (`admin/server/modules/tabitEmployees.js` `addTabitEmployees`, after the phones)
  takes the stored reports of the job's months (who punched, and the report name = the payroll's key), keeps the people in
  Tabit's ACTIVE list, matches the branch's `employees` rows by the normalized name (the phone only when no name matches) and
  INSERTs the wizard's row (no wage, no ID number, roles [], t101 0, contractor 0) for the unmatched; one inactive match →
  `active = 1`; several matches or two Tabit people with one name → a conflict, reported only; at most 30 inserts per branch per
  run; `TABIT_EMPLOYEE_ADD=0` turns it off. Every run writes a `file_uploads` row kind `TABIT_EMPLOYEES` (the names) — the Upload
  history and Joya's System page ("עובדים חדשים מטאביט") show it. The wizard's step 3 list then holds only people who punched
  without being in Tabit's active list. Dry run on production 2027-01-02: would add 7 in Raanana (the 5 kitchen names of chat
  #624 + 2 floor), 7 in Ramat Hahayil, 19 in Rosh Pina; by hand `node scripts/tabit_shift_fetch.js --employees` (dry run) /
  `--apply`. Tests `node --test scripts/test_tabit_employee_add.js`. Deploy: pull, `allegro-admin` restart (no build, no SQL).
  **Update jobs from the chat** (same day, owner: "initiate a cron job / update process from the chat, e.g. אנא עדכן טבלת עובדים
  מהשיפט"): `admin/server/modules/jobs.js` runs the cron jobs' functions on demand (tabit_employees / tabit_shifts / tabit_rota /
  tabit_all / beecomm / drive_invoices; one at a time per group; the 06:30 Tabit cron now goes through `start('tabit_all')`), Local
  Data API `/jobs`, `/jobs/state`, `POST /jobs/:key/run` (admin only; `local_api_readme.md` → "Update jobs from the chat"); the words
  and the list are shared with Joya in `shared/jobCommands.js`; Joya's chat starts the job at once, no model, and writes the summary
  when it ends (`hq/CLAUDE.md`). Tests `node --test scripts/test_jobs.js` (stubbed work), hq `test/test_job_commands.mjs`. Deploy: pull,
  `allegro-admin` restart, hq build, `joya-hq` + `joya-runner` restart.
- **Tabit Shift work plan** (סידור עבודה, the Rota page; 2026-10-29) → `tabit_rota` (one row per slot: date × shift ×
  role × employee, planned times, published; open slots have no employee; no usernames/phones). API: `/api/rotas/?date=
  <Sunday>` → `/api/cells/?rota__in=…` + `/api/shifts/`, `/api/roles/`; same login. A fetch replaces that week of the
  branch from today on; days that passed keep the plan stored before them (Tabit's plan is edited after the day;
  owner 2026-10-30; `--replace-past` in the script replaces them). The daily 06:30 job copies this week and next week; by hand: `node scripts/tabit_rota_fetch.js [--week
  YYYY-MM-DD] [--apply]`.
  Table created on prod 2026-10-29 (`scripts/utils/create_tabit_rota_table.sql`); week 2026-10-25 loaded.
- **Employment type** (2026-11-04): `employees.contractor` = 0 שכיר / 1 קבלן / 2 מוגבל שעות (dropdown on the
  Employees page). מוגבל שעות: the export (`buildExportRow` → תלוש, Micpal/Shiklulit files) pays at most 182h at
  100% and 45h at 150% a month (`capPayrollHours` in `shared/wage.js`); the saved payroll keeps every hour. Step 4
  flags them (clock icon, view "Exceeded cap"). Step 4 buttons: Save (payroll + labor cost, no file) and one Export
  dialog (format מיכפל / תלוש, employee numbers; `/payroll/export-file`, `/payroll/export-tlush-xlsx`).
- **Bank Hapoalim files** ("תנועות בחשבון", e.g. `excelNewTransactions.xlsx`) → Upload page → `bank_transactions`
  (admin only). A row is stored once: `row_key` = the row's fields without the running balance + its number among
  equal rows in the file; `UNIQUE` + `INSERT IGNORE`. Test: `node scripts/test_bank_hapoalim.js`.
  **Bank transaction status file** ("סטטוס עסקאות", e.g. `eventsStatus.xlsx`; owner 2026-11-13: "support this file through the upload
  page, a specific table, merge it with the bank sheet") → Upload page kind `BANK_EVENTS` → `bank_events` (created on prod
  2026-11-13; `scripts/utils/create_file_upload_tables.sql`): the orders given on the bank site — transfers with the payee's name
  and bank account, who submitted them, when, cancelled or not; standing-order authorizations; cheque cancellations. A stored
  row only gets its status refreshed; the export holds 1,000 events at most (upload regularly). The merge
  (`admin/server/modules/bankEvents.js`: same amount, executed on the line's day or up to 4 days before, the name must agree when
  the line has one): Local Data API `/bank/events` + `event` on the transfer rows of `/bank/transactions/stored`; Finance API
  `/bank/open` and the reconciliation report name the transfer lines (`payeeSource` `events`) and mark section-2 book lines paid by
  transfer (`kind` transfer + `event`) — the start of "a supplier paid by transfer has no instrument word in the books". Tests
  `node --test scripts/test_bank_events.js` (no DB). Deployed 2026-11-13 (`c77cd4e`: pull, root build, `allegro-admin`, hq build,
  `joya-hq` + `joya-runner` restarted); the owner uploads the file on the Upload page. Fix 2026-11-14 (`a278109`, `allegro-admin` restarted): the
  events read from the DB are Date objects — one formatter `stamp` for Date and string, else no transfer was ever named.
  **Money in named by the uploaded bank file** (2026-11-15, owner: the 50,000 FROM אן-קור of 10/4/26, reference 452606556, looked
  like the 50,000 TO אן-קור of the same day): `admin/server/modules/bankFileNames.js` — a bank line still without a name gets the
  other side from `bank_transactions` (same account, day, reference, signed amount): "המבצע: <name>" = `payeeRole` `from` (shown
  "מאת: …"), "לטובת: <name>" = `to`, `payeeSource` `bank_file`, `payeePurpose`; in the report, `/finance/bank/open` (`meta.bankFile`)
  and the Local Data API stored rows. Named 112 more section-1 lines on production, 103 of them money in. Tests in `test_bank_events.js`. Deployed 2026-11-15 (`7b7fdd0` + `935ddf3`: pull, root build, `allegro-admin`, hq build, `joya-hq` + `joya-runner`;
  `joya-hq` was down ~1 minute on `7b7fdd0` — an unescaped apostrophe in a single-quoted note string: run `node --check` on changed
  hq server files before a commit, the hq build checks only the client).
  **RTGS (זה"ב) orders** (2026-11-15, owner: unnamed lines with reference 12268 = Hashavshevet's bundle number of "העברת זה"ב נט"): the status
  file holds them as a type of their own, `העברת זה"ב` → `typeCode` `rtgs` (`EVENT_TYPES` in `parsers.js`; `type=transfer` on `/bank/events`
  includes them); the lookup takes both types and the instrument must agree (`isRtgsLine`: a זה"ב statement line takes only an RTGS
  order, a plain line only a plain order, a book line either). All 18 זה"ב lines of section 1 named on production (141 from the status file in all). Deployed 2026-11-15 (`34415c4` + `60adfc7`, `allegro-admin` restarted; `34415c4` alone named NO transfer on
  production — a Hebrew value with a double quote written inline in the SQL broke the server's mysql2 named-placeholder parser
  (ER_PARSE_ERROR) while the local one coped: always pass such values as parameters, and read the report's notes after a deploy).
- **Order system shut down permanently** (owner's order, 2026-11-02; reopen only when the owner says so):
  `PERMANENT_SHUTDOWN = true` in `order_sys/server/orderState.js` fixes the state to shutdown (a restart, the
  11:00–15:00 schedule and the admin cannot reopen it); the site stays online with "closed until further notice";
  card payments and coupon orders are refused (503). The admin top bar no longer shows/polls the order-system
  dropdown (`admin/client/components/Layout.js`). To reopen: set it to false, put the dropdown back, build, restart
  `allegro.service`.
- **Finance API** (2026-11-07): `GET /local-api/v1/finance/*` in the admin (`admin/server/modules/financeApi.js`, rules in
  `shared/finance_map.json`, spec `finance_api_readme.md`) answers the 24 Pastalina finance use cases from `allegro_finance`
  (read only, loopback only, like the Local Data API). Its DB settings are `FINANCE_DB_*` in the root `.env` (default: the
  admin's `DB_*` server, database `allegro_finance`). Test: `node --test scripts/test_finance_api.js` (local
  `allegro_finance_dev` from `hash-sync/.env`; the mixed endpoints also read the production `allegro` DB). Deployed
  2026-11-07 (`4a88e42`, `allegro-admin.service` restarted). Joya side built the same day (`hq/src/services/finance.js`,
  chain admin only, in הנהלת חשבונות; `hq/README.md` → "The books"). Every number still carries the `not_validated` warning until the accountant checks it.
- **Bank reconciliation report** (דוח התאמת בנק מפורט, 2026-11-07): admin menu "Bank reconciliation" (`/bank-recon`, admin role
  only) → `GET /admin/bank-recon/report?company=&account=&from=&to=&format=json|html|xlsx` (`admin/server/modules/bankRecon.js`,
  Hebrew HTML in `shared/bankReconHtml.js`, shared by the server and the page; `bankReconBehavior` there adds the collapsible
  sections and the Google-Sheets-like column filters on פרטים / מוטב / חשבון נגדי, 2026-11-07). Reads `allegro_finance` only. Sections: open
  bank lines, open book lines (cheques excluded), cheques cleared (paired by cheque number + amount, else Hashavshevet's
  match group) and cheques not cleared; "open" = no Hashavshevet match up to `to`. Summary ties to 0 on the local copy.
  Test: `node --test scripts/test_bank_recon.js` (needs `FINANCE_DB_*`). Deployed 2026-11-07. Also in Joya HQ (page
  `/accounting/bank-recon` + chat calc `bank_recon_report`) through the Finance API `GET /finance/bank/report[/accounts]`.
  **Filters** (2026-11-13, owner: "supplier, cheque / type of movement, a specific name (prompt only) — best support in the API
  to save AI tokens"): `shared/bankReconFilter.js` — `kind` (cheque, transfer, card, direct_debit, deposit, fee, authorities,
  salary, other; every row gets one), `party` (account key or part of the name), `q`, `amount`, `sections`, `facets=1` on
  `/admin/bank-recon/report` and `/finance/bank/report` (+ `/facets` for the pickers); the summary stays for the whole account,
  `filtered[section]` = kept of all. Pickers "סוג תנועה" / "ספק / מוטב" on the admin page and Joya's page; the chat puts
  the words in the calc params (planner rule "FILTERS of bank_recon_report"). Tests `scripts/test_bank_recon_filter.js` (no
  DB), `scripts/test_bank_recon.js`; eval `f-bank-recon-filter-*`. Deployed 2026-11-13 (`c77cd4e`). The supplier picker is a
  searchable list: each name shows its rows in the report and, in red brackets, its bank moves with no record in the books
  (section 1; `facetsOf` → `bankOpen`). Deployed 2026-11-13 (`43c3a18`: pull, root build, `allegro-admin`, hq build, `joya-hq` + `joya-runner`).
  **Noise toggle** (2026-11-15, owner: "a noise cancellation toggle button: de facto cancelled cheques (older than 60 days), two
  opposite moves with the same details (name and sum) on the books or the bank"): `shared/bankReconNoise.js` tags `noise.rule`
  `reversal` (sections 1 and 2: two opposite rows, same payee / reference on the bank side, same counter account on the books
  side, same amount, within 90 days); `report.noise` = counts per section. A cheque past due > 60 days and not cleared is NOT noise
  (owner, same day: "those lines should be handled"): `todo.rule` `stale_cheque`, `report.todo`, a red "לטיפול" box, never hidden.
  Deployed 2026-11-15 (`19fc9f0`: pull, root build, `allegro-admin`, hq build, `joya-hq` + `joya-runner`). Filter
  `noise=hide` (API, Joya calc param, planner rule "בלי רעשים"); the HTML starts with the noise rows hidden and a button shows
  them (the summary always includes them); Excel column "רעש". On production 2026: 239 noise rows (24 bank, 134 books, 81 cheques).
  Tests `scripts/test_bank_recon_filter.js`, `scripts/test_bank_recon.js`. Deployed 2026-11-15 (`62428e9`: pull, root build,
  `allegro-admin`, hq build, `joya-hq` + `joya-runner`).
  **Cheque beneficiaries** (2026-11-07): every bank cheque line shown (report section 1, `/finance/bank/open`, `/bank/suggestions`,
  the Local Data API `/bank/transactions/stored`, so also Joya's bank chat) gets `payee` / `payeeSource` from Hashavshevet at
  read time (`admin/server/modules/chequePayees.js`: `cheques` by number + amount, else the journal entry with that reference and amount,
  else the Priority cheque file = `priority` (2026-11-11), else the cheque archive in Drive = `image` / `image_guess` (2026-11-16), else `missing` = not in Hashavshevet yet). Test: `node --test scripts/test_cheque_payees.js`.
  **Cheque archive in Drive** (2026-11-16, owner: "load the index.json from the cheques folder in the drive and use it to extract names wherever
  needed to reduce the 'לא נמצא בחשבשבת' cases" → "all" seven use cases): the owner's machine files the scanned front of every cheque the bank
  paid in the Drive folder `CHEQUE_ARCHIVE_FOLDER` (default the owner's folder; `<company folder>/index.json` + `cheques/<payee>/<no>.jpg`; the
  payee of a cheque the books and Priority do not know is READ FROM THE PICTURE — 336 of 1,358 on 2026-11-16, 17 unsure guesses). The admin reads
  the index with the invoice agent's Google login (`admin/server/modules/chequeArchive.js`, 5-min cache, nothing stored; company by
  `shared/finance_map.json` → `chequeArchive.folder`). Uses: (1) the cheque lookup's fourth source — `payeeSource` `image` (name read from the
  picture, same number AND amount; shown "(מהצ'ק)") / `image_guess` ("? (מהצ'ק, לא ודאי)"), and `imageId` / `image` on EVERY cheque line that has a
  scan — so the report (section 1, Excel column "תמונת הצ'ק", notes and `summary.bankOpen.cheques.image / imageGuess / withImage`), `/finance/bank/open`,
  `/bank/suggestions`, the Local Data API stored rows and Joya's bank chat all get them; the 📷 link streams the picture through
  `/admin/bank-recon/cheque-image/:id` (admin page) or `/finance/cheques/image/:id` → Joya `/api/joya/finance/cheque-image/:id` (only ids in the
  index) and opens it in a modal over the report (close button, backdrop, Escape; "פתח בחלון חדש" inside; owner 2026-11-18 — `bankReconBehavior`
  in `shared/bankReconHtml.js`, so the admin page, the print page and Joya's frame all do it); (2) Finance API `GET /finance/cheques/archive` (`books=missing` = the bookkeeper's work list: name, amount, bank day, picture, and the
  account with that name) + Joya calc `cheque_archive`; (3) `/cheques/all` joins the scans and adds archive-only rows (`source` `archive`) — so Joya's
  cheques file too; (4) Joya `statement_compare`: an onlyTheirs payment gets `archiveCheque` when a scanned cheque has that amount near that date;
  (5) a cheque by number plans `cheques` + `priority_cheques` + `cheque_archive`. On the local copy, 2026 section 1: 29 named from the picture, 12
  guesses, 7 left. Tests `scripts/test_cheque_archive.js` (no DB), `test_cheque_payees.js`, `test_bank_recon.js`, `test_finance_api.js`
  (`/cheques/archive`, `/cheques/image`); eval `ca-*`, `pc-*`. Deployed 2026-11-16 (`a046632`: pull, root build, `allegro-admin`, `joya-hq` + `joya-runner` restarted; the agent's Google files were already on the droplet). On production that day, section 1 of 2026: 283 cheques named from the picture, 17 guesses, 19 missing (7 with a scan), 379 with a 📷.
  **The card (כרטסת) next to every line** (2026-11-18, owner: "I want the card index number next to each line to improve the process; complete
  every row. One card for all employees: make sure it is an employee by the admin's employees table or another way; no specific supplier or other
  role → the employee card, marked by color"): `admin/server/modules/bankLineAccounts.js` gives every section-1 bank line `counterAccount` /
  `counterName` / `counterSource` (`books`, `name` incl. `finance_map` `cardAliases`, `employee` = Priority's employees supplier 108 or the admin's
  employee tables, `history` = past journal entries with that name, `employee_guess` = a person's name with no card, to check, `text` = the bank
  text's past matches) / `counterBasis`, and `counterEmployee` for the one employees card (`finance_map` `employees.account` = 450001 "עובד");
  sections 2 and 3 carry the books' own. Shown as a "כרטסת" column (blue = employees card, lighter + "?" = a guess, tooltip = why) in the page,
  the Excel (3 columns, blue fill), `/finance/bank/open` (`meta.cards`), `/finance/bank/report` and Joya's chat (`card`, `cardSource`,
  `employeesCard`; rule in `hq-analyst.js`). On the local copy, 2026 section 1: a card for 643 of 758 lines (147 employees, 38 guesses, 115 without a card). Tests
  `scripts/test_bank_line_accounts.js` (no DB), `test_bank_recon.js`, `test_finance_api.js`. Deployed 2026-11-18 (`d2dad64`: pull, root build, `allegro-admin`, `joya-hq` + `joya-runner` restarted); on production that day, 2026 section 1: a card for 640 of 753 lines, 113 without.
  **Only the period's rows** (2026-11-18, owner: "when I ask bank recon for 2026 it ignores the date and shows tons of data from 25"):
  `tagOlder` (`shared/bankReconFilter.js`) marks `older` on open rows dated before `from` (open cheques by the cheque's date) and counts them
  in `report.older`; filter `older=hide` drops them; the HTML page starts with them hidden behind a button, the Excel has a "לפני התקופה"
  column, Joya's calc sends `older=hide` unless the user asks for everything open (`older: "show"`; planner rule). The summary always
  counts them. Tests `scripts/test_bank_recon_filter.js`, `test_bank_recon.js`.
  **Section 3ג + Hashavshevet import file** (2026-11-18, owner: "the unpaid old cheques: a section 3ג of cheques over 60 days — cancelled (never
  reached the beneficiary → delete) or rejected by the bank; export to Hashavshevet moves import Excel; checkboxes per row, select all, filters"):
  the stale cheques (`todo.stale_cheque`) leave 3ב for `chequesStale` (`summary.chequesStale`, in the tie-out; `bounced` when an open "החזרת
  שיק" bank line has the number and amount; `suggestedAction`); a cheque reversed by a plain journal entry counts as cancelled. Every section
  has a selection mode ("בחירה": checkbox column, select all visible, count + sum, Excel of the chosen rows); 3ג exports the reversal moves
  as Hashavshevet's import Excel (headers = its `ImportJournal` fields, defined name `jurnal`, text keys) or movein.dat (short method, cp1255,
  5-digit references only) — `admin/server/modules/hashavshevetMoves.js`, `POST /admin/bank-recon/export`, Finance API `POST
  /bank/report/export`, Joya `POST /api/joya/finance/export`. The move = Hashavshevet's own storno (negative amount on both sides, reference =
  the cheque number); an import cannot set cheque_id, so the cheques module still lists the cheque until cancelled there. Format facts in
  `finance_api_readme.md` → "What Hashavshevet imports". Tests `scripts/test_hashavshevet_moves.js` (no DB), `test_bank_recon.js`,
  `test_bank_recon_filter.js`.
- **Bank moves missing from our books — the reconciliation tool in Joya HQ** (2026-12-25, owner: "a new reconciliation tool; focus first
  on the list of bank moves missing from our books; two boxes side by side: right = every bank move without a match_num (date, entity,
  כרטסת, reference, sum, a checkbox), a click fills the left box with the candidate book moves — same card, same reference or the book
  reference inside the bank one, same sum or ±5%, date ±2 weeks; no candidate → tick; export the ticked lines as Hashavshevet moves for
  the automatic reconciliation"): `shared/bankMissingMatch.js` (pure rules: sum and date required, card / reference = strong, the shared
  employees card = weak `card_shared`; `bankLineMoves` = one journal move per bank line, money out debit the card / credit the bank, money
  in the other way, the bank's reference and day) → `admin/server/modules/bankMissing.js` over the report (section 1 of the period +
  section 2 + the open cheques as book lines) → Finance API `GET /finance/bank/missing`, `POST /finance/bank/missing/export` (`cards` =
  typed cards for lines without one; Excel with the `jurnal` name or movein.dat — `movesWorkbook` got a `help` option for its guide sheet)
  → Joya page `/accounting/bank-missing` under Tools (`hq/CLAUDE.md`). Local copy, 2026 as of 2026-11-07: 275 open bank lines, 8 strong /
  39 weak / 228 no candidate, 56 without a card, 6.4 s. Tests `node --test scripts/test_bank_missing.js` (no DB). Deploy: pull,
  `allegro-admin` restart (no root build), hq build, `joya-hq` restart. Deployed 2026-12-25 (`93e3194`: pull, `allegro-admin`, hq build,
  `joya-hq` restarted); on the droplet, 2026 as of 2026-12-25: 742 open bank lines, 154 strong / 207 weak / 381 no candidate, 120 without a card.
- **System page in Joya HQ** (2026-11-18, owner: "a system option in the main menu which displays this data" — the last update date of the
  bank, Hashavshevet and the rest): `admin/server/modules/dataFreshness.js` → Local Data API `GET /system/freshness` (read only: the
  Hashavshevet copy — sync run, bank page, matches, journal, cheques, batches; the bank files; Tabit; Beecomm; the Drive indexes; the Priority
  file — each with the last business date, the last load, rows, `state` ok / late / stale against an expected cadence, and Hebrew notes
  that compare the sources) → Joya `/api/joya/system/freshness` → page `/system`, main-menu item "סטטוס מערכת" (chain admin; since 2026-12-04 below the
  menu separator above "הגדרות", renamed from "מערכת"; the language choice moved from the menu to a "שפה" tab of the Settings page the same day, owner). Test
  `scripts/test_data_freshness.js` (no DB). Needs an hq client build on deploy. **App update** (same day): every hq build has an id
  (`hq/vite.config.js` → `__JOYA_BUILD__` + `prod/version.json`), `GET /api/version` serves it, the app checks hourly and offers a reload
  dialog when the server's build differs (`hq/client/version.js`, `UpdateDialog.js`); the System page has an "עדכן אפליקציה" button.
- **Payments in Joya HQ** (תשלומים, 2026-11-07): a Joya main-menu area (chain admin) for the planned bank transfers — said in
  the chat ("תשלם לאבי כהן 5,000 ₪ ב-15 בנובמבר", "כל חודש ב-10 …", "תזיז את תשלום #12 …"), listed today / this week / upcoming,
  and marked paid only by a matching line of the uploaded bank file (`bank_transactions` via the Local Data API). Joya's own
  table `joya_payments` (`hq/sql/add-joya.sql`, created on production 2026-11-07). `hq/README.md` → "Payments". The cash-flow
  view will sit next to the payments board (owner). Deployed 2026-11-08 (`63218b2`, hq build, joya-hq + joya-runner restarted).
- **Drive invoices against the books** (2026-11-08, owner): Finance API `GET /finance/invoices/drive-check`
  (`admin/server/modules/financeApi.js` + `invoiceDrive.js`, rules `shared/invoiceMatch.js`, `shared/finance_map.json` →
  `drive`): the admin reads the invoice agent's `index.json` files from the accountant's Google Drive with the agent's
  own login (`INVOICE_DRIVE_CREDENTIALS`, `INVOICE_DRIVE_TOKEN` in the admin `.env`), matches each invoice with a Hashavshevet
  entry (party account by ח.פ., total with VAT, date, reference) and writes the flag `books.matched` back into Drive; daily
  06:45 where `INVOICE_DRIVE_AUTO=1`. Joya calc `missing_invoices` (chain admin; "invoices not booked yet", one part per channel — Drive is the first channel, not the only one). Tests `scripts/test_invoice_match.js`,
  `scripts/test_finance_api.js`. The agent runs on the owner's machine (cron every 15 min, connected 2026-11-05, 611
  Pasta Lina invoices filed by 2026-11-08); its filing keeps the flags. Deployed 2026-11-08 (`3cce655`): the Google files live in `/home/twit/.secrets/invoice-drive/` on the droplet (the admin runs as user `twit`), `allegro-admin`, `joya-hq` and `joya-runner` restarted.
- **Files to Drive + supplier invoices from the books** (2026-11-09, owner): Joya makes a Google Sheet in the owner's Drive
  folder when the user asks for a file, for a list too big for the chat, or for something to share — any calculation, any
  area (`hq/src/services/sheets.js`, `hq/src/lib/sheetTabs.js`, plan `file`, hq README → "Files to Drive"); the Excel link
  under a chat table stays. Uses the invoice agent's Google login (accountant@allegrogruppo.com, `INVOICE_DRIVE_*`) and the
  folder id `JOYA_SHEETS_FOLDER` — both must be in `hq/.env` on the droplet (the admin's files are in
  `/home/twit/.secrets/invoice-drive/`; hq runs as `twit`). Finance API `GET /finance/invoices?side=supplier` (+ `entryDate`
  on both sides) and Joya calc `supplier_invoices`: the books' supplier invoices with the entry date. Tests
  `scripts/test_finance_api.js`, `hq/test/test_joya_lib.mjs`; eval `x-file-*`, `f-supplier-*`. Needs an hq client build on deploy.
- **Statement compare — השוואת כרטסת לקוח / ספק** (2026-11-10, owner: part of the chat, no menu item): in Joya's accounting
  chat (chain admin) the user attaches the party's כרטסת (PDF with text, .xlsx or CSV) with the paperclip, the server keeps only its text (`hq/src/services/attachments.js`:
  `pdftotext -layout` when installed on the server, else `pdf-parse` — new root dependency, `npm install` on deploy), the AI
  planner extracts the rows, calc `statement_compare` pulls our account card (`/finance/ledger`) and `shared/statementCompare.js`
  returns only the differences (missing on each side, amount differs, the balance gap). hq README → "Statement compare".
  **The התאמת כרטסות page** (2026-12-02, owner: "a dedicated interface like the bank recon … a filter tool and sections: on our side and
  missing on theirs, the opposite, common"): the chat answer opens Joya's page `/accounting/statement-recon?request=<id>` (the
  question's stored comparison, now with the matched pairs — `shared/statementCompare.js` `matched`), four filterable sections with
  totals; see `hq/CLAUDE.md`. No admin change.
- **אסמכתא 2 on the read side** (2026-12-03, owner: "when we upload Hashavshevet to our server it seems that we skip אסמכתא 2"): the sync
  never skipped it (`hash-sync/src/mapping.js` `Ref2` → `journal_entries.reference2`; the counts agree with the source — 7,723 of 16,976 entries
  on the local copy, 8,095 on production), but the readers showed only `reference`. Now `reference2` (null when 0) is on the rows of
  `/finance/ledger`, `/statement`, `/cash` and `/aging` lines, `/bank/open?side=book`, `/bank/suggestions`, the bank reconciliation report's
  sections 2 / 2ב (HTML + Excel column "אסמכתא 2", `q` searches it), the views `v_journal` / `v_bank_open_book` (applied on the local copy;
  production needs `HASH_ENV_FILE=env.production node src/schema.js --production` in `hash-sync/`, owner's permission — no reader uses the
  views), `statement_compare` pairs their document number with our אסמכתא 2 too (`numberFits`), Joya's התאמת כרטסות page shows אסמכתא 2
  when אסמכתא 1 is 0 (`hq/lib/statementRecon.js` `refOf`), and the writer prompt adds the column "אסמכתא 2" to a table that has it. On a
  supplier invoice אסמכתא 1 is often 0 and the supplier's invoice number sits in אסמכתא 2. Tests `scripts/test_statement_compare.js`,
  `test_bank_recon_filter.js`, `hq/test/test_statement_recon.mjs`. Deployed 2026-12-03 (`b45264a`: pull, root build, `allegro-admin`, hq build,
  `joya-hq` + `joya-runner` restarted; the droplet's `/finance/ledger` returned `reference2` 70822 on a סוסון הים invoice and the report HTML has
  the column). The production views are still the old ones (owner's permission needed).
- **Icons on top of every table in Joya HQ** (2026-12-02, owner): copy as HTML with inline styles (for an email), Excel download,
  Google Sheet in Drive opened in a new tab — `shared/tableTools.js` (self-contained browser code, also inlined into the bank
  reconciliation HTML by `shared/bankReconHtml.js`, so the admin's report page gets the copy icon on every table too), Joya routes
  `POST /api/joya/tables/xlsx|sheet`; see `hq/CLAUDE.md`.
- **Employee numbers in the payroll software** (2026-12-02, owner: "an API to cross an employee name with its Micpal number, so
  that the HQ can use it"): Local Data API `GET /employees/payroll-numbers?q=<name or number>` (`admin/server/modules/payrollNumbers.js`:
  `payroll_soft_ix` — the software's own list, loaded on the Shifts page; `096` = פסטה לינה in Micpal, `60` = פרימיום איטליה in
  Shiklulit — crossed with `employees` by the ID number, else by one same-named employee of the company = a guess; a name in any
  spelling, words then consonant skeleton; a number exactly; no ID numbers in the answer) + Joya calc `employee_number`. Since
  2026-12-03 (owner) every Joya employee list carries the number (ID link, else the cross list's name link = a guess) and the
  calc `staff_changes` answers "who left and who is new last month" with the name and the number only (`hq/CLAUDE.md`). Production
  2026-12-02: 1,451 numbers, 324 linked by ID, 13 by name, 95 employees without a number (81 active). Tests
  `node --test scripts/test_payroll_numbers.js` (no DB). `local_api_readme.md` → "payroll-numbers".
- **Priority cheque file** (2026-11-11, owner: "all the cheques created in Priority… use it when you need more info about
  cheques and you don't have it in our books or the bank details; a constant file, our history, no updates; e.g. בהתאמות
  בנקים"): `shared/priority_cheques.json` (2,678 Pasta Lina cheques written in Priority, April 2025 – March 2026, with the
  invoices each paid) built by `node scripts/priority_cheques_import.js` from `scripts/data/priority-cheque.xlsx`. Read by
  `admin/server/modules/priorityCheques.js`: the cheque lookup's third source (`payeeSource` `priority` — the bank recon
  report, `/finance/bank/open`, `/bank/suggestions`, the Local Data API's stored bank rows, Joya's bank chat; on the local
  copy it names 1,002 of the 1,398 bank cheques Hashavshevet does not know) and the Finance API `GET /finance/cheques/priority`
  (+ `number=` on `/cheques`) behind Joya's calc `priority_cheques` ("שיק 10777 של מי?" asks Hashavshevet and Priority
  together). Tests `scripts/test_priority_cheques.js` (no DB), `scripts/test_cheque_payees.js`, `scripts/test_finance_api.js`;
  eval `pc-*`. No DB table. Deployed 2026-11-11 (`ff83715`: pull, `allegro-admin`, `joya-hq`, `joya-runner` restarted).
  **One table + a fixed Drive file** (same day, owner): Finance API `GET /finance/cheques/all` (`admin/server/modules/chequesAll.js`:
  Hashavshevet's cheques module + Priority, one row per cheque, joined by number + amount, `bankDate` from the statement) and
  Joya's fixed Google Sheet "שיקים – חשבשבת + פריוריטי · Joya" in the owner's temp folder, rewritten in place ON DEMAND
  (owner: no schedule) — by calc `cheques_file` and by every future-cheques question (`hq/src/services/fixedSheets.js`; record
  in `joya_settings`); the button is under the answer. hq README → "Fixed files in Drive". Deployed 2026-11-11 (`0b74fba`: hq
  built, `allegro-admin`, `joya-hq`, `joya-runner` restarted; the server's login rebuilt the same file, id `1TlHB1H0…h4E`).
  Owner's rules for שקלפ (future cheques, same day): no dates = today → the end of the third month ahead; the chat shows one
  table by day with a sum per day; the Drive file = a summary tab + a tab per month, day sums and a month total
  (`hq/src/services/fixedSheets.js` `chequeTabs`, `finance.js` `futureChequesRange`; hq README → "Future cheques by day").
  Deployed 2026-11-11 (`3996b9a`, joya-hq + joya-runner restarted, no build). Then (owner): the file shows ONLY the future
  cheques of the asked window (default 3 months), not the history — name "שיקים לפרעון · Joya", `chequesWindow`. Deployed 2026-11-12 (`3ffc85f`, joya-hq + joya-runner restarted, no build).
  **Bank balance per day in שקלפ** (2026-11-12, owner: "always from the start of the current month, not from today; add the bank
  account balance — until today from the bank sheet or Hashavshevet, the balance at the end of each day, and the expected
  balance deducting the cheques and payments; green = old, red = future"): Finance API `GET /finance/bank/balances` (the
  uploaded bank file `bank_transactions`, else Hashavshevet `bank_lines.running_balance`, one closing per day; a file day
  uploaded that same day is provisional and loses to Hashavshevet) + Joya `futureChequesData` / `chequesByDay` with balances
  and the planned payments (`hq/src/services/finance.js`): the default window is the start of this month → the end of the
  third month, every day of the chat table and the Drive file carries the balance (🟢 real / 🔴 expected in the chat,
  green / red rows in the sheet). Tests `scripts/test_finance_api.js`, `hq/test/test_joya_lib.mjs`; hq README → "Future
  cheques by day, with the bank balance". Deployed 2026-11-13 (`0a229f0`: pull, `allegro-admin` restarted, hq built, `joya-hq` + `joya-runner` restarted).
  Tests `scripts/test_statement_compare.js`; eval `st-*`. Needs an hq client build on deploy; `apt-get install poppler-utils`
  on the droplet is optional but gives better Hebrew PDF text.
- **Downloads page** (2026-11-07): admin menu "Downloads" (`/downloads`, admin role only; `admin/server/modules/downloads.js`,
  `admin/client/pages/Downloads.js`). `GET /admin/downloads` lists the install packages, `GET /admin/downloads/hash-sync-windows`
  builds the Hashavshevet sync Windows package from the deployed repo (`hash-sync/scripts/build-windows-package.js` + jszip,
  now a root dependency) and sends the zip; nothing is stored. Guide for the Windows side: `hash-sync/windows/INSTALL.md`
  (install.cmd → .env → check.cmd → sync-now.cmd → schedule.cmd = Task Scheduler 02:00 as SYSTEM). Deployed 2026-11-07 (`5d4db47`,
  root `npm install` + `npm run build`, `allegro-admin.service` restarted; checked with an admin login through the public URL).
- **Legal** (2026-11-18, owner: "create api in the allegro admin that manage the legal part … a main menu item in the HQ app: legal …
  complete browsing and download of any file; the AI should address questions like what was the story with <a claimant>, what was the
  verdict, the last decision, when is the next hearing"): the owners' court cases (נט המשפט). The archive is built on the owner's machine
  (`~/legal/<person>/`, tools in `~/legal/_tools`: papers, OCR text, AI description of the key papers, AI story of every case,
  `catalog.json`) and copied to the Drive folder "legal" (`LEGAL_ARCHIVE_FOLDER`, default the owner's folder) with the invoice agent's
  login. The admin reads the catalogs from Drive (`admin/server/modules/legalArchive.js`, 5-min cache, nothing stored) and serves the
  **Legal API** `GET /local-api/v1/legal/*` (`legalApi.js`, spec `legal_api_readme.md`): people, cases (search by a name in any spelling —
  consonant skeleton, so "baldman" finds "בלודמן"), one case with its key facts (verdict, last decision, next hearing), hearings ahead,
  papers by words, a paper's text, the PDF by its Drive id (only ids in a catalog). Joya HQ: main-menu area "משפטי" (`/legal`, chain
  admin only), calcs `legal_*` — see `hq/CLAUDE.md`. Tests `node --test scripts/test_legal_archive.js` (no Drive, no DB). Deployed
  2026-11-18 (`313adb9`: pull, `allegro-admin` restart, hq build, `joya-hq` + `joya-runner` restart; no new settings needed; the
  API answered on the droplet — people, name search, hearings, a 6 MB PDF).
  **One store by case number + the archive by the court login** (2026-11-28, owner: a case both owners are a party of was stored
  twice, 1,486 papers; "use the person logged in on the court site as the indicator of the correct storage"): the owner's machine
  keeps `~/legal/cases/<case>/` once per case, `~/legal/index.json` with `people` per case, `~/legal/people/<person>/` (the site's
  list, notes) and ONE `~/legal/catalog.json` (`people` per case) — `~/legal/_tools/restructure.mjs` moved the old `<person>/`
  folders (second copies → `~/legal/_trash`, delete when happy; `drive_upload.mjs --migrate` moved the same in Drive, no re-upload).
  The admin (`legalArchive.js` `splitCatalog`) reads the root `catalog.json` and splits it per person, so every `person` filter and
  the Legal API stay as they were; the old layout is still read when the root has no catalog. `GET /legal/sync/plan` adds `probes`
  (cases only that person is a party of) and `person=all` → `{ plans }`: the Joya extension (1.2.0) opens a probe case of each archive
  after the login and files into the archive whose case opened; no archive picker. First check (same day, owner: the page shows
  his ID number at the top): `~/legal/people/<person>/person.json` `{ idNumber }` → the catalog's `peopleInfo` holds a salted
  SHA-256 only → the plan passes it → the extension (1.2.1) hashes the number the page shows; the probes are the fallback.
  **Papers from the new interface** (same day; the old personal area answers 403 to every file download since 2026-11-21, with both
  logins): the extension (1.3.0) reads the lists in the old interface, then switches the same tab to the new interface and fetches each
  missing paper's pages from its data service, builds an A4 PDF of the page pictures (`joya-extension/pdf_pages.js`) and sends it to
  Joya; case-level papers (כתב תביעה…) exist only in the old interface and stay "not in the new interface". The service gives a
  paper's pages only after its case was opened in the new interface (its own lists; extension 1.3.4, 2026-11-29).
  **The old interface's own files again** (2026-11-30, owner: "try different approaches until all files are downloaded"; the first
  Itzik run left 144 papers only the old interface lists): the 403 hit only a request sent by the extension itself — the page's own
  request is still answered with a redirect to the file (a real click gave a text PDF). Extension 1.4.0: while the tab shows a case
  (phase 1), `court.js` `paperRequest` sends the icon's request from the page without following it, the manager reads the file's
  link from the request log (`webRequest`, `onBeforeRedirect` / `onHeadersReceived`) and fetches it (host permission for the file
  store); real text PDFs, every listed paper; only what the old interface refuses goes to the new interface. A case with no paper
  folder in the old interface (חדל"ת / פר"ק: 5162-07-22, 43423-06-20, 42013-04-19) is listed from the new interface's own lists
  (`court_new.js` `openCase` → `rows` in the old row shape) and fetched as pages. Reload the extension after a pull. Tests
  `scripts/test_legal_archive.js`, `hq/test/test_legal_sync.mjs`, `hq/test/test_pdf_pages.mjs`.
- **Bank update from the bank site** (2026-11-22, owner: "update the bank data in the system the same way we have with the legal: click
  the button, it opens the login to the Poalim bank, downloads the missing bank data of the Allegro account and the Pasta Lina account
  and pushes it to the database — the transactions, the transfers, and the new cheque images"): the Joya browser extension
  (`joya-extension/`, renamed from `legal-extension/`, one extension for both jobs — reload it from the new folder) opens the Bank
  Hapoalim business site (`biz2.bankhapoalim.co.il`), the user logs in by himself, and the extension reads the site's own JSON: the
  moves of every configured account (`shared/restaurants.json` `bank_accounts`; Pasta Lina 12-584-136663; the Allegro account
  12-584-136661 is seen in the statement but NOT configured yet — add it when the owner confirms) from 7 days before the last stored
  day, and the front picture of every paid cheque the Drive archive lacks. Joya HQ (`hq/src/services/bankSync.js`, card
  `hq/client/BankUpdate.js` on the System page) passes everything to the admin's Local Data API `/bank/sync/*`
  (`admin/server/modules/bankSync.js`, `local_api_readme.md` → "Bank update from the bank site"): the site rows are mapped to the
  Excel row shape with the same `row_key`, plus a text-free move key against the older Excel rows, so nothing is stored twice; a
  `file_uploads` row "bank-site …" per import; the pictures go to Drive through `chequeArchive.js` `addChequeImage` (payee from the
  books / Priority, else `_unknown`). Not yet: the transaction status file (סטטוס עסקאות — the site's page for it was never mapped;
  the Upload page still takes it) and the payee read from the picture. The site's field names follow the open-source
  israeli-bank-scrapers (same backend) and the owner's 2026-11-15 cheque session (memory `bank-cheque-images`); the first real run
  must be watched: the site's `accountId` format and the exact JSON shape are confirmed only then. Tests `scripts/test_bank_sync.js`,
  `hq/test/test_bank_extension.mjs`. Deployed 2026-11-22 (`3ebc271`: pull, hq build, `allegro-admin`, `joya-hq` + `joya-runner`
  restarted; `/bank/sync/plan` answered on the droplet). The owner must load `joya-extension/` in Chrome in place of the old one.
  **Cheques the bank has no picture of** (2026-11-28, owner: "these cheques are empty on the bank site as well — use a placeholder and
  don't retry; show how many were empty the first time"): 24 Pasta Lina cheques of 2–17/11/2025 answered "not a picture (application/json,
  0 bytes)" on every run (the same since the hand run of 2026-11-15). Now the extension posts them to `/bank/sync/cheque-no-image`
  (through Joya) → a PLACEHOLDER row in the archive's `index.json` (`noImage: true`, `chequeArchive.js` `addChequeNoImage`);
  `chequesWithoutImage` treats it as covered (`archive.noImage`), the archive readers see no picture (not in the work list, no 📷); the
  run's `imagesEmpty` is shown in the card ("N צ׳קים בלי תמונה בבנק") on the run that found them only. Extension 1.0.2 (reload it).
  Tests `scripts/test_cheque_archive.js`, `hq/test/test_bank_extension.mjs`.
- **Beecomm update on demand** (2026-11-22, owner: "add the update button to the Beecomm as well — to initiate the update process on
  the server"): `admin/server/modules/beecommSync.js` runs the nightly Beecomm loader (`scripts/server/analoader/index.js`) as a child
  process of the admin — one at a time, shared with the 06:00 cron job in `server.js` — and keeps the last runs in memory; Local Data
  API `GET /beecomm/sync/state`, `POST /beecomm/sync/start` (admin only, `local_api_readme.md` → "Beecomm update on demand"); Joya's
  System page card `hq/client/BeecommUpdate.js` (`hq/src/services/beecommSync.js`, `/api/joya/beecomm/sync/*`). The loader prints its
  errors and exits 0, so the result is read from its output (`verdict`). Tests `node --test scripts/test_beecomm_sync.js`. Found the
  same day: the production server never loaded Beecomm — its `.env` had no `BCOM_BO_API_KEY` / `BCOM_BO_REFRESH_TOKEN` and the 06:00
  job failed every night; the owner's own admin (port 3021) did the load, and stopped after 16/11. The owner put the two settings
  on the droplet on 2026-11-22 and ran the loader by hand (16–21/11 loaded); the server loads from then on. Deployed 2026-11-22 (`cc69f61`: pull, hq build, `allegro-admin`, `joya-hq` + `joya-runner` restarted; `/beecomm/sync/state` answered on the droplet).
  **Beecomm blocks the droplet** (found 2026-11-28; every run since 26/11 and the owner-request run of 25/11 05:01 failed `save failed:
  Request failed with status code 403`, the loader prints `Error: { message: 'Forbidden' }`): the Google login token is fine on the server, but
  Beecomm's API gateway (`x-amzn-errortype: ForbiddenException`, CloudFront) refuses every cube call from 157.245.241.116 — the same code and
  settings work from the owner's machine. Probably a firewall rule against hosting providers / non-Israeli traffic. 25–27/11 were loaded from
  the owner's machine (`cd scripts && node server/analoader/index.js` — the loader reads `../.env`, so start it in `scripts/`). Owner's choice 2026-11-28: the
  nightly job is back on the OWNER'S MACHINE — crontab `30 6,13 * * *` (06:30 Israel time, a second try at 13:30 if the machine was off; log
  `~/logs/beecomm-loader.log`); the droplet's 04:00 job and the Joya button keep failing until Beecomm allows the server's address. Then (owner, same day: "disable the
  update from the admin and delete the cron on the server"): `BEECOMM_SYNC=off` in the droplet's root `.env` — the admin schedules no
  06:00 job (`beecommSync.disabled()` in `server.js`), `/beecomm/sync/start` answers `503 disabled`, Joya's card says why and greys the
  button (`joya.beecommSync.disabled`). To go back to the server: remove the setting, restart `allegro-admin`, delete the owner's crontab line.
  **Beecomm through the Joya extension** (2026-11-28, owner: "support the update Beecomm through the Joya extension"): the loader got two
  transports — `BCOM_CUBE_PLAN=<file>` records every cube request (`cubeKey` = sha1 of path + sorted payload) and saves nothing,
  `BCOM_CUBE_REPLAY=<dir>` answers from `<key>.json`. Admin `beecommSync.js` `extPlan` (plan run + a 1-hour token from the server's refresh
  token) / `extAnswer` / `extToken` / `extFinish` (a normal run, `via: "extension"`, allowed with `BEECOMM_SYNC=off`) / `extCancel`, Local
  Data API `POST /beecomm/sync/ext/*`; Joya pass-through `/api/joya/beecomm/sync/ext/*`; extension `joya-extension/beecomm-run.js` (job
  `beecomm`, no tab, no login; version 1.1.0, host permission for the cube API); card button "עדכן דרך הדפדפן". Tests
  `scripts/test_beecomm_sync.js`, `hq/test/test_bank_extension.mjs`. Needs an hq client build on deploy; the owner reloads the extension.
- **Cheque pictures as cards in Joya's chat** (2026-11-23, owner: "if I asked for cheque images, display them on a card list with
  the options to copy and share"): under an answer that used the cheque archive (a cheque by number, the work list, the cheques of
  a payee) or asked for pictures in words, Joya shows the scanned cheques as cards (picture, number, payee, amount, bank day) with
  Copy (PNG to the clipboard) and Share (the share sheet with the file) — `hq/client/ChequeCards.js`, `hq/lib/chequeCards.js`. No
  admin change (the admin already serves `imageId` on every cheque line). `hq/README.md` → "The pictures as cards in the chat".
- **The שקלפ page in Joya HQ** (2026-11-22, owner: "a convenient UX for the שקלפ: a page that lists forward the daily cheques or
  expenses like known bank payments (הוראות קבע) by date; a click on the date opens a card with the cheques and orders of that day —
  cheque number, beneficiary, sum; move forward and backward month by month"): Joya menu "שיקים לפרעון" → `/cheques`
  (`hq/client/pages/Cheques.js`), data `hq/src/services/finance.js` `chequesMonth` (the chat's future-cheques data + the known bank
  payments of `hq/src/services/standingOrders.js`, learned from the stored bank file's standing-order lines 515 / 469: seen in ≥ 2 of
  the last 4 months → expected on the usual day with the last amount). No admin change. `hq/README.md` → "The שקלפ page". Deployed 2026-11-22 (`cc9b78d`: pull, hq build, `joya-hq` + `joya-runner` restarted).
  **Two links first** (2026-11-28, owner): a chat question about the שקלפ or the bank moves is answered at once, with no AI, with two
  links — the page (`/cheques` or `/bank/lines`, with the company and the month named) or "כאן בצ׳אט" (the same question again, answered the
  normal way). `hq/lib/pageChoice.js`, `ask` in `hq/src/services/ai.js`; chain admin only. No admin change.
- **Invoice agent: several mailboxes, several Drive folders, the latest invoices** (2026-11-22, owner). The agent runs on the
  OWNER'S MACHINE (cron every 15 minutes), not on the server; its folder is not in git. `invoice-agent/config/`: `mailboxes.json`
  (accountant@allegrogruppo.com = main, saved login; the owner's Gmail = `"login": "ask"`: read only by `npm run backfill`, with
  an approval in the browser each time, its login is never kept — owner's decision), `targets.json` (`main` = `Invoices` in the
  accountant's Drive; `owner` = the owner's own Drive folder `1liJwaBH…`, shared with accountant@ as editor), `companies.json`
  (a company's `target` decides the folder: פסטה לינה, אלגרו גרופו, פרימיום איטליה, ג'ויה רום (`taxIdOnly`), אונו ורדה, ג'ויה אור
  מסעדות → main; אן-קור, ניוראל לוגיק, ווסט פרונט, אבוקדו פלאנט → owner). `npm run rematch` moves a newly added company's
  invoices out of `_unmatched`; `npm run latest` lists the newest FOUND. The 2-year backfill of the owner's Gmail ran 2026-11-20
  (7,252 emails, 925 filed). Fixed the same day: an email too big for the model stopped every run since 2026-11-05.
  **The latest invoices in Joya**: Finance API `GET /finance/invoices/drive-latest` (no company; `shared/invoiceLatest.js`,
  `invoiceDrive.js` `listAllIndexes` + `INVOICE_DRIVE_EXTRA_FOLDERS`, default the owner's folder) → Joya calc `latest_invoices`
  ("תראה לי את החשבוניות האחרונות": newest found first, by the found time in Israel time, not the invoice date). Tests
  `node --test scripts/test_invoice_latest.js` (no DB), `scripts/test_finance_api.js`; eval `li-*`.
- **Invoice agent: one file, many invoices; upside-down pages; never one invoice over another** (2026-12-02, owner, about
  `Invoices/פסטה לינה/expense/אוטו דגים`: "many mismatch between the file name and invoice number … the pdf contains several
  invoices — split it … 180 degrees rotation — fix it … afraid we overwrite the right invoice with a wrong one"): a month's scan
  bundle (36 pages, one invoice per page, upside down) had been saved WHOLE under every one of its numbers — 397 of 2,661 files in
  the archive were such copies. Now the model names each invoice's `pages` and `rotation`, `invoice-agent/src/pages.js` confirms
  the number on those pages (pdftotext, else OCR: pdftoppm + tesseract, `apt install poppler-utils tesseract-ocr` on the owner's
  machine), cuts only those pages with pdf-lib and turns them upright; unconfirmed → the whole file stays, `page_check`
  `unverified`. A duplicate = same number AND total AND date; the same number with another total/date is saved as
  `<number> (2).pdf` with `same_number` on both rows; a Drive file is never adopted by name unless its md5 matches.
  `npm run repair` (`src/repair.js`) fixed the archive in place on 2026-12-02 (same Drive ids and names; originals in
  `invoice-agent/data/repair-cache/<md5>`): a one-row file is never cut (a long invoice has several pages — the first run cut 23
  such files to page 1, restored the same day from the cache), a bundle's pages come from Claude and are confirmed by the page text;
  374 rows repaired (373 cut out of bundles, 1 turned), 8 one-row files whose number OCR could not read kept whole. Still twice in
  the archive, not touched: the same invoice filed under the supplier AND under our own company's name (the model swapped buyer
  and seller once — 5 KSP invoices of אן-קור, 7 דרך ארץ of פסטה לינה). Index rows carry `pages`, `page_count`,
  `rotation`, `page_check`, `source_file`, `source_pages`. README → "One file, many invoices". Tests `npm test` in `invoice-agent/`.
- **Annual reports in the invoice agent** (2026-12-12, owner: "search my email for annual reports, preferred signed, deploy to annual
  reports folders per company; joya and premium to the accountant's drive, the rest to mine; the target is global/annual-reports; make it
  part of the invoice agent"): `invoice-agent/src/annual.js` — the normal run also reads every email that speaks of annual statements
  with a second prompt (kind: financial statements / tax return 1214; company, year, draft, and whether the auditor's report and the
  balance sheet carry handwritten signatures) and files the PDF as `<target root>/global/annual-reports/<company>/<company> – דוחות
  כספיים <year> – חתום (רו״ח ומנהל) | חתום ע״י המנהל בלבד | לא חתום | טיוטה.pdf` + `index.json` (the root = the company's target, so
  ג'ויה רום / פרימיום איטליה → the accountant's `Invoices`, the owner's four companies → his folder); `npm run annual -- [--mailbox]`
  searches a mailbox on purpose with capped exact searches (Gmail's Hebrew search is loose). First filing done by hand the same day:
  33 documents 2011–2025 of 6 companies, signatures checked by eye; the restaurant companies have none yet. README → "Annual reports".
- **The invoice archive in Joya HQ** (2026-12-03, owner: "make sure the HQ has access to the invoices folder of Pastalina,
  understands the structure and is able to navigate", folder `Invoices/פסטה לינה בע״מ`): Finance API `GET /finance/invoices/drive`
  (`shared/invoiceArchive.js` over the agent's `index.json` files: the companies → a company's suppliers / customers → the files,
  by `company` / `direction` / `party` / `number` / `q` / dates; no books) and `GET /finance/invoices/drive/file/:id` (the PDF or
  picture streamed, only ids in an index — `invoiceDrive.js` `readInvoiceFile`). Joya: calc `drive_invoices`, menu item "ארכיון
  חשבוניות" → page `/invoices`, files at `/api/joya/invoices/file/:id` (`hq/CLAUDE.md`). Tests `node --test
  scripts/test_invoice_archive.js`, `scripts/test_finance_api.js`. On 2026-12-03 the archive held 2,661 files in 11 folders
  (פסטה לינה 1,358: 80 suppliers, 10 customers). Deployed 2026-12-03 (`221172e`: pull, `allegro-admin` restarted, hq build, `joya-hq` +
  `joya-runner` restarted; the endpoint and a file stream answered on the droplet).
- **Supplier invoice tracking** (מעקב חשבוניות ספקים, 2026-12-03, owner: "a new page: matched table — on the right how the invoices
  appear on the Drive: number, מס' הקצאה, date and sum; on the left how they appear in the books, same fields, the number from
  reference 2; the match: first the allocation number, then the number (at least 3 last digits equal) and the date and the sum; a
  dedicated page, a link when the user asks; below it the unmatched"): `shared/invoiceTracking.js` (pure rule: `trackInvoices`,
  `filterTracking`) → Finance API `GET /finance/invoices/tracking` (`financeApi.js`, reuses the drive-check's Drive index and
  supplier-invoice entries; `finance_api_readme.md`) → Joya route `GET /api/joya/invoices/tracking`, page `/invoices/tracking`
  (`hq/client/pages/InvoiceTracking.js`: company, period, search; the matched table with the Drive columns first = on the right in RTL
  and the books' columns after; then "בדרייב ולא בספרים" and "בספרים ולא בדרייב"; totals; a link from the archive page), calc
  `invoice_tracking` (the counts and the page button under the answer — `AskBox.js` `InvoiceTrackingPage`; planner / writer rules
  in `hq/runner/team/parts/finance.js`). Tests `node --test scripts/test_invoice_tracking.js`, `scripts/test_finance_api.js` (route
  list, bad params); eval `it-*`. Deployed 2026-12-03 (`391a88d`: pull, hq build, `allegro-admin`, `joya-hq` + `joya-runner` restarted; on the droplet,
  2026: 1,026 Drive invoices, 858 matched (91 by the allocation number), 168 in Drive only, 2,273 book entries without a Drive file, 6.5 s).
- **"נפרע" after a bank update** (2026-12-04, owner: "I updated the bank data — some cheques show נפרע and the picture, some only the
  picture; how come?"): `/finance/cheques/all` marked a cheque paid only by Hashavshevet's bank page (`bank_lines`, which lags the bank),
  while the bank update writes the uploaded bank file (`bank_transactions`) and the Drive pictures. Now `mergeCheques` (`chequesAll.js`)
  takes three paid sources, `bankSource` on the row: `hashavshevet`, `bank_file` (the file's cheque lines, action 493 / "שיק", the
  company's `bank_accounts`) and `archive` (the scanned picture alone; its date = the bank day); the earliest day wins, Hashavshevet on
  a tie; the books' `state` is untouched. So Joya's שקלפ page and chat show נפרע the moment the bank update ran. The שקלפ day card is in
  three parts (owner, same day): cheques not paid yet, cheques paid, standing orders (and planned payments when there are any) — each a table
  with the copy / Excel / Google Sheet icons and its own total, then the totals of the parts and the day's total (`f6f7d5a`). Tests
  `scripts/test_cheque_archive.js`, `test_finance_api.js` (`/cheques/all` now reads two pages: the archive passed 5,000 rows). Deployed
  2026-12-04 (`77816b1`: pull, hq build, `allegro-admin`, `joya-hq` + `joya-runner` restarted; on the droplet the 22 cheques due 3/12: 12 paid by
  the bank file, 1 by the picture alone, 9 not paid yet).
- **"Unexpected token u in JSON at position 0" in the chat** (2026-12-04, owner, the bank chat): request #437 was a file answer (a sheet not
  shown in the chat) and one of its calcs failed — `bank_summary` from January 2025 asked the admin for the asked period PLUS a comparison
  period of the same length (1,406 days) and `/bank/transactions/stored` refused ("date range is limited to 800 days"); a failed calc has no
  `result`, the runner's `trimResults` (`hq/runner/runner.js`, keep = 10 for an unshown file) did `JSON.parse(JSON.stringify(undefined))`
  and Node 18 threw that message, hiding the calc's own error. Fixed: a result-less calc is left as it is; `bank_summary` keeps the admin's
  800-day window (the comparison period shrinks, `comparedWith.note`); a file of `bank_transactions` takes every row (the sheet had held only
  the 30 shown). Deployed 2026-12-04 (`d03d219`: pull, `joya-hq` + `joya-runner` restarted, no build).
- **"Tools" submenu in Joya's main menu** (2026-12-04, owner: "a sub menu: tools; move all the pages we've built so far; not part of the
  sections like bank, bookkeeping"): the main menu keeps the chat areas (מלאי ורכש, כח אדם, ביצועים; admin: מנכ"ל, בנק, הנהלת חשבונות);
  "כלים" (chain admin, `navGroups` in `hq/client/JoyaApp.js`, folded unless the open page is one of them) holds תנועות בנק, דוח התאמת בנק
  מפורט, התאמת כרטסת, תשלומים, שיקים לפרעון, ארכיון חשבוניות, מעקב חשבוניות ספקים, משפטי, מערכת. The highlighted item is the longest
  matching path (`activeItem`), so /bank/lines no longer lights "בנק" too. Deployed 2026-12-04 (`473d43e`: pull, hq build, `joya-hq` restarted).
  Then (owner, same day): "משפטי" is a main-menu section with the plain chat only (`/legal`, AREA 7); the case list and the hearings are
  "ניהול משפטי" under Tools (`/legal/manage`, `pages/Legal.js` without the chat tab; `/legal/:number` unchanged). `94f77f8`.
- **The AI team in Joya HQ** (2026-12-03, owner: "extend the team: a GM, an accounting team — CPA, accountant, payroll accountant —
  experts in the Israeli rules, a legal team — criminal, business and tax law; best results and the most efficient token usage, use
  the models with care"): the one analyst became five members (`hq/runner/team/`), the question's words choose the member
  (`hq/lib/teamRouter.js`), each member has its own smaller prompt and calc list, the experts add an assessment (Opus) or an
  explanation (Sonnet) from draft knowledge files the firm's CPA and lawyer must check, a badge under every answer, a GM chat
  (menu item מנכ"ל) and a team-usage card on the System page. No admin change. Details `hq/CLAUDE.md` → "The AI team",
  `hq/runner/README.md`. Deploy: pull, hq build, `joya-hq` + `joya-runner` restarted; the runner's `claude` login needs Opus and Haiku.
  **The team describes itself** (2026-12-04, owner: "transparent — if I'm asking to map the team it should answer, and even use graphics"):
  a question about the AI team ("מי בצוות ה-AI ואיך הוא עובד", "map the team", "who are you") is answered at once by the server from
  `hq/lib/teamMap.js` (no model): the members' table, the user's own members, the steps and the models, plus a drawing of the way of a
  question (`hq/client/TeamMap.js`). Each member's prompt names its role. No admin change.
  **The analytics team** (2026-12-04, owner: "an analytics team that can address performance questions about finance, manpower, inventory
  and procurement; familiar with the Beecomm API, the shifts, the bank; can talk with the accountant team"): the member אנליסט/ית (every
  user) takes the sales, performance, stock and purchasing questions and the analysis words (margins, trends, KPIs, food / labor cost, per
  branch) — with its own prompt part (the sources: Beecomm, Tabit, the bank file, the books, the order lists; the KPI formulas; the answer
  format), the performance / bank / manpower parts, and seven books' analysis calcs; an analysis question that asks for a judgement about
  the books or tax gets the CPA's assessment on the analyst's data ("בהתייעצות עם רו"ח"). Knowledge file `hq/runner/team/knowledge/analyst.md`
  is a draft (sector reference ranges marked לבדיקה). Details `hq/CLAUDE.md` → "The analytics team". No admin change.
  **The CEO flow** (2026-12-05, owner: "the CEO accepts the user prompt, knows the chat history, can ask for clarification, assembles the
  team — a task per member — waits no more than a minute, merges, may run another round, and sends the complete data to a new Writer
  agent"): every chat request = CEO triage (Sonnet; a clarification is answered at once) → tasks per member in parallel (≤ 60 s each,
  the computes merged on the request) → the CEO's merge and at most one more round → the Writer. `hq/runner/team/ceo.js`, `writer.js`,
  `hq/runner/runner.js`; `JOYA_CEO_MODEL` (sonnet) replaces the Haiku router. Details `hq/CLAUDE.md` → "The CEO flow". No admin change.
  **The CEO and the Writer on Fable** (2026-12-26, owner: "upgrade the CEO and Writer models to be fable latest"): `JOYA_CEO_MODEL` and the
  new `JOYA_WRITER_MODEL` default to the CLI alias `fable` (= the newest Fable model, `claude-fable-5-2` that day; checked through the
  CLI locally and as root on the droplet); the members' planners stay on Sonnet, the assessments and the legal drafts on Opus. The team
  map, the drawing's strings and the runner README name it. Deploy: pull, hq build, `joya-runner` restart (`joya-hq` too for the map text).
  **The Writer's complete answer** (same day, owner: "an extended Excel skill, exposed to the chat history, composes the best answer —
  partial answers sent the user into an endless loop"): the Writer reads the last 8 questions with their answers, must answer every
  part of the request and never repeat a partial answer, and can ask the hub for a Google Sheet of every row (`[[file: …]]` →
  `POST /joya/ai/runner/:id/file`, `hq/src/services/ai.js` `fileForAnswer`). The Writer signs the answer off: a part a member could
  still bring → `[[incomplete: …]]` → the CEO's completion round → the Writer writes again. `hq/CLAUDE.md`. Deployed 2026-12-26 (`1612ade`: pull, hq build,
  `joya-hq` + `joya-runner` restarted; the runner logs "CEO fable … writer fable", build `1612ade-202612260217`).
- **The income for VAT in Joya HQ** (2026-12-26, owner: "refactor the income calculation for VAT: from Beecomm the credit cards + 80%
  of חבר + the cash, the rest ignored; the Wolt invoices of the month from the income invoice archive; all the income invoices from
  Hashavshevet; detailed = every brand, חבר full and 20% less; regular = cards, חבר after the 20%, the customers with their totals; all numbers with
  VAT"; then: "be precise: the request is income for VAT; detailed — don't show me the invoices table" → the customers are one row per
  customer in both, the invoice rows only on `invoices: true`): calc `vat_report` rebuilt — `hq/src/services/vatIncome.js`
  (Beecomm per restaurant, the Drive archive through `/finance/invoices/drive`, the books through `/finance/invoices`), the rules in
  `hq/src/lib/vatRules.js`, the sums in `hq/src/lib/vatIncome.js`; the register postings and the Wolt income accounts of the books are
  shown apart and not added (they would count the same money twice). No admin change. Deployed 2026-12-26 (`bc36eac`: pull, `joya-hq` +
  `joya-runner` restarted, no build). In that run the books' November 2026 register and Wolt postings looked doubled — for the bookkeeper.
- **The VAT report in Joya HQ** (2026-12-26, owner: "short and detailed reports: VAT income (VAT output), VAT expense (VAT input), and the
  VAT report, which contains the VAT output minus the VAT input"): calc `vat_statement` (`hq/src/services/vatStatement.js`,
  `hq/src/lib/vatStatement.js`) runs the income and the input reports together and gives the VAT to pay per company and month; the chat
  words "דוח מע"מ" / "מע"מ לתשלום" go to it. Several months (same day): one calc over the range, every month computed and shown on its own,
  a 3-minute task deadline for these calcs, Beecomm months fetched 4 at a time. No admin change. Deployed 2026-12-26 (`ef9348e`, with the
  progress-and-stop feature: pull, hq build, `joya-hq` + `joya-runner` restarted). Live check before the deploy: Pasta Lina September–November
  2026 in 15 s, every month its own line.
- **The input VAT in Joya HQ** (2026-12-26, owner: "support creation of input VAT (detailed and non detailed): all the expenses from
  Hashavshevet, compared with the invoices archive; notify me about the invoices that are in the archive and not in Hashavshevet;
  then show the report"): calc `vat_input` (`hq/src/services/vatInput.js`, sums in `hq/src/lib/vatInput.js`) over three Finance API
  reports — the supplier invoices (`/invoices?side=supplier`), the tracking match of the Drive archive against the books
  (`/invoices/tracking`) and the VAT accounts (`/vat`). The archive-only invoices open the answer as an alert. No admin change.
  Deployed 2026-12-26 (`cf1a41a`, with `97f4aae`: pull, `joya-hq` + `joya-runner` restarted, no build).
- **Progress and the stop button in the Joya chat** (2026-12-26, owner: "instead of 'no answer' after 150 s the client should ask for the
  status; after verifying nothing is stuck the answer explains in a few words what was done and what is left; the user can halt at any
  state, the halt button part of the progress notification"): the runner reports every stage to the hub, the chat shows done / left with
  a stop button, a stop or the Writer's hard limit (7 min) ends in a short answer, never "no answer". `hq/runner/README.md` → "Progress and
  the stop button". No admin change. Deployed 2026-12-26 (`ef9348e`: pull, hq build, `joya-hq` + `joya-runner` restarted). **Fix** (same
  day, owner: "I clicked the halt button and nothing happens"): the hub's compute / file / document steps rewrote the whole meta and erased
  the stop — every meta write is now a JSON merge patch, and the runner interrupts a running computation. Deployed 2026-12-26 (`371779b`,
  with `b116f0b` — the detailed income for VAT shows Wolt as Beecomm records it, as invoiced, and the deduction between them — and
  `ce21e9d` — every Beecomm payment type month by month in `payments_summary`'s period rows: pull, `joya-hq` + `joya-runner` restarted, no build).
  **Wolt and תן ביס in the income for VAT** (2026-12-26 evening, owner: "first pick all the income invoices for those customers, then check
  the archive for invoices missing from the books and add those; in 10bis only: no income invoice and no archive invoice → just use the
  Beecomm numbers"): each channel is a line of its own — the books' invoices first, plus the archive invoices with no match in the books;
  when the books post the channel as a monthly summary nothing can be matched one by one, so the part of the archive total above the
  books' total is added by totals (2026-12-27, owner: the November report "did not sum the Wolt from the archive" — it had kept the
  books' 207,818 against the archive's 284,226) and the gap is shown for the bookkeeper; only תן ביס falls back to Beecomm, Wolt with
  nothing is 0 and said. `hq/CLAUDE.md`. Deployed 2026-12-27 (`633bcfb`, then the by-totals rule `c850966`: pull, `joya-hq` +
  `joya-runner` restarted, no build).
- **Invoices entered more than once** (2026-12-26, owner: "an API that pulls the invoices distinct and non-distinct from Hashavshevet
  with the count — so we know which invoice was inserted more than once and how many times"): Finance API `GET /finance/invoices/duplicates`
  (`admin/server/modules/financeApi.js`; `finance_api_readme.md` use case 28): the entries of the invoice types grouped into documents
  (party account + number + amount), `count`, `extra` = amount × (count − 1), `all=1` for every document, `dateField=entryDate` for the
  day they were keyed in. Joya calc `invoice_duplicates`; the input VAT report carries the same check as a second warning. October 2026 on
  production: 30 documents entered more than once, 31 extra entries, 317,598 with VAT, all pairs keyed in on the same day (16–18 November;
  by the entry date only 3 were keyed in during October). Tests `node --test scripts/test_finance_api.js`, `hq/test/test_joya_lib.mjs`.
  Deployed 2026-12-26 (`79f5991`: pull, `allegro-admin`, `joya-hq` + `joya-runner` restarted, no build).
- **One chat in Joya HQ** (2026-12-05, owner: "remove all the sections and have only one: chat; a floating chat icon elsewhere; delete all
  history of the other chats on production"): the main menu = צ׳אט (`/chat`, every user, area 8) + Tools; the old area routes redirect;
  a floating chat button on every other page; the server accepts area 8 only. The 311 requests of areas 1–7 were exported to
  `/root/joya-ai-requests-areas-1-7-2026-12-05.json` on the droplet and deleted (the 7 of the GM chat, now the chat, stayed). No admin change.
  **Super admin** (same day, owner): `users.json` admin `superAdmin: true` (moti); only the super admin changes the team rules / the CEO's
  behaviour (`hq/src/access.js`, `ai.js` `checkRule`, the CEO prompt). Users removed the same day: eatalia, michael, matan.
- **Joya builds the payroll Excel the admin's way** (2026-12-05, owner: "when payroll's Excel is requested go through the process of the
  admin — update from Tabit, create the payroll data and export it by this format — with the shift error list"): Local Data API
  `POST /payroll/build?branch=&month=[&refresh=1]` + `GET /payroll/build.xlsx` (`admin/server/modules/payroll.js` `buildMonthPayroll`:
  the Shifts page's process without saving — Tabit refresh for admins, extraction, saved advances, meals from the shared break rule
  `shared/payrollBreaks.js` (the page imports it too), the calculated השלמה אמיתית, every employee's payslip lines; the shift issues,
  exceptions, hour caps, unexportable and new employees) → Joya calc `payroll_files` builds by default and lists the shift issues
  (no saved-month option since the same day: the first try planned it and gave the 3-employee saved file). The two files go to the
  owner's Drive folder as Excel, replaced in place per branch × month, and the chat links them (owner: "to the Drive only, and provide
  the link"). `local_api_readme.md` → "payroll/build". Verified against the owner's export of רמת החיל 2026-11. Deploy: root build,
  `allegro-admin`, hq build, `joya-hq` + `joya-runner`.
- **The request map in Joya HQ** (2026-12-05, owner): "מפת הבקשות" gives the super admin, at once and with no model, the 56 request types
  the system knows (example, member, what the system does, what you get, times asked) — compressed from the whole chat history and the
  eval questions; `hq/lib/requestMap.js`, add a row per new capability. The CEO reads the same map when it triages a request (the type each
  task follows, the tool whose link goes under the answer). No admin change.
- **The legal writer in Joya HQ** (2026-12-05, owner: "a legal writer — a lawyer that prepares legal documents (Word / PDF) that can go
  to lawyers / court, on the best model; and switch to work directly with the writer on the document"): the member עו"ד מנסח/ת of the legal
  team (chain admin) writes a response / motion / statement of defence / warning letter from the case facts in the archive on Opus, saves
  it as a Google Doc in the owner's Drive folder (Word / PDF through Joya), and the chat can switch to work directly with it on that Doc
  (no CEO) until "סיום". `hq/CLAUDE.md` → "The legal writer". No admin change. Deploy: hq build, `joya-hq` + `joya-runner`.
- **Micpal: a row per rate stays** (2026-12-07/08): the owner asked to roll the rows per real rate (up to 3, same employee number)
  back to one row per employee, because a test file seemed to price every hour at the first row's rate; deployed as `f7b1edc`, then
  the owner found he was wrong and the rollback was reverted the next morning (`13ba136`). The rule in `payroll_calc_rules.md` (a row per
  rate, up to 3, a 4th excluded and reported) is the one in force. Deploy: root build, `allegro-admin` restarted.
- **The new joya.co.il** (2026-12-08, owner: "copy the content of our site joya.co.il and rebuild with React (SSR) and a fresh modern
  design, under the folder joya.co.il"): `joya.co.il/` — Express + Vite SSR (React 18 `renderToString`, `hydrateRoot`; no react-router:
  page changes are full loads; JSX in `.js` through the folder's own `vite.config.js`), port 3025. Every word and fact lives in
  `joya.co.il/content/*.json` (branches, menus, home texts, reviews, events, careers, privacy, blog), copied from the WordPress site that
  day (58 pages crawled through `wp-json`; menus parsed from the menu pages; 284 pictures → WebP in `public/img`; the PDF menus
  compressed with Ghostscript into `public/menus`, 27 MB). Pages: home with the "branch board", branch, branch menu, events, careers,
  delivery, business lunch, book, gift card (BUYME iframe), accessibility, privacy, blog. Forms → `POST /api/lead` → `data/leads.jsonl`
  (+ optional `JOYA_SITE_LEADS_WEBHOOK_URL`); no email yet. Old WordPress addresses 301 to the new pages (`REDIRECTS` in
  `server/data.js`). Herzliya is in the content with `listed: false` (the old home page no longer shows it). Deployed 2026-12-08 (`418f36b`: pull, `npm run joya:build`,
  `joya-site.service` created and enabled, nginx block on port 80); certbot waits for the owner's DNS change (joya.co.il and www still
  point to the WordPress host). Deploy later: pull, `npm run joya:build`, `systemctl restart joya-site`. Design: Frank Ruhl Libre + Heebo, green
  #17402B / red #C8202F / mint #E9F0E6, the branch board as the main element; `joya.co.il/README.md`.
- **The legal timetable** (2026-12-13, owner: "some discussions are missing … crucial to be accurate about when and where discussions
  take place; extend this page to contain tasks and their schedule; tasks are generated from decisions"): the court's own hearing list of
  every open case is read on every legal update (extension 1.5.0 → `sittings` in the inbox → `file_in.mjs`), the dated events of every
  decision / protocol / summons of the open cases are read by AI on the owner's machine and checked against the paper's text
  (`~/legal/_tools/events.mjs` → catalog `documents[].events`), and `admin/server/modules/legalCalendar.js` merges both into one
  timetable (`GET /local-api/v1/legal/calendar`: hearings, tasks, checks — `legal_api_readme.md`). Joya: the "לוח זמנים" tab of
  ניהול משפטי, calc `legal_tasks`, task done marks in `joya_settings`. Before: the second owner's cases had no court list at all and only the
  last 4 decisions were scanned — four hearings were missing. Tests `node --test scripts/test_legal_calendar.js scripts/test_legal_archive.js`.
  Deploy: pull, `allegro-admin` restart (no root build), hq build, `joya-hq` + `joya-runner`; the owner reloads the extension and runs an update.
  **An old extension is refused** (2026-12-24, owner: "35 papers failed: not in the new interface"): the two runs after the deploy came from the
  extension copy loaded before 30.11 (no `oldPapers` / `calendarCases` in the summary) — no court hearing list, no old-interface files, and the
  page said nothing. Now `GET /joya/legal/sync/state` carries `extension.required` (the repo's `joya-extension/manifest.json`, `legalSync.js`
  `REQUIRED_EXTENSION` / `extensionCheck`), the legal card turns the button off with a note when the loaded extension is older, the run summary
  carries `extension`, `calendarFailed` / `calendarError` are shown, and a hearing list the site answers 500 to is asked once more (1.5.1).
  **The court list's real fields + one half only** (2026-12-24, the first 1.5.x run: 35 papers from the old interface, the list of 5 of 7 cases;
  owner: "the hearing list was not read for 2 cases: the site answered 500 — investigate"): the raw row showed the first reading took
  `sittingActivityStatusID` (a number) for the status and the long `sittingTypeToolTip` for the kind — fixed to `sittingActivityStatusName` /
  `sittingTypeName`, plus `sittingAddress` → `hall`, `vcMeetingLink` → `link` (a Zoom link, shown in the timetable), `courtName`, `postponedDate`.
  The 500: the site refuses ONE of the two Sittings lists (past / future) of the same cases on every run (two labour cases, two insolvency
  cases). Now the half that answered is sent with `sittingsPartial`, `file_in.mjs` keeps the stored rows of the other half (and moves
  `sittingsAt` on only when the future half is fresh), the catalog carries `sittingsPartial`, `legalCalendar.js` adds a check naming the older
  half, the card shows "נקרא חלקית ב-N תיקים" with the site's answer (the error text now carries the body, up to 120 chars — read it in the
  next run's `calendarPartial` to learn which half and why). Extension 1.5.2 (reload it). Tests `scripts/test_legal_calendar.js`, `hq/test/test_legal_sync.mjs`.
  **The 500 explained** (same day, checked in the browser with the owner's login over his 12 cases): the future list answers 500 with an empty
  body for EVERY case with no hearing ahead (the two labour cases, two closed ones) and 200 for every case that has one — the court's server
  fails on an empty list; its own page shows "טרם נקבע דיון חדש" for them. Extension 1.5.3: that answer, twice, = an empty future list
  (`noFuture`, the summary's `calendarNoFuture`), so the case counts as read whole and the stale "נקבע" rows go; a 500 with a body or on the
  past list is still a partial read. `OFF` also matches the site's "התבטל".
- **Joya chat — the 5 improvements of the chat-experience review** (2026-12-31, owner: "implement, run full test and deploy to
  production"): the chat's memory of results across turns + a pinned file, clarification options and assumption chips, the automatic
  complete file when a list was cut, Hebrew failure lines with "send again" + a runner-health banner + retry keeps the old answer +
  undo on delete, 👍/👎 feedback + a sources footer + a capability check before "there is no way", and (same day, owner) the fast
  path: a known recurring report skips the CEO and is written on the faster model (`hq/lib/fastPath.js`). `hq/CLAUDE.md` → "The
  chat-experience review". No admin change. Deploy: pull, hq build, `joya-hq` + `joya-runner` restarted.
- **The department from the Tabit clock + the 150% limit without Saturday / holiday** (2027-01-02, owner, about a chat answer on the
  kitchen employees of Raanana: a kitchen employee was missing and one employee's hours were "108.19 vs 131.20"): Raanana's two Tabit
  apps are its departments (`shared/restaurants.json` `tabit_shift_departments`: 4212 kitchen, 1198 floor) — `/shifts/raw` rows carry
  `app` + `department`, `meta.people` carries Tabit's own month total and its error days (a day punched twice is counted twice by
  Tabit, a day with exits only as 0; `tabit_shifts` keeps every pair once — that is the whole 108.19 / 131.20 difference);
  `/payroll/build` employees carry `hoursByRate` + `byRole`. Payroll: `payroll_data[role].rest150` = the שבת/חג part of the 150% band;
  the 45-hour 150% limit (warning + the מוגבל שעות cut in `shared/wage.js`) counts the real overtime only; the pay is unchanged
  (`payroll_calc_rules.md` 2.8). Details `hq/CLAUDE.md`. Tests `node scripts/test_tabit_shift.js scripts/test_payroll_tabit.js
  scripts/test_wage_caps.js`. Deploy: pull, root build (back up `dist/`), `allegro-admin`, `joya-hq` + `joya-runner`.
  **The rule when testing hours** (same day, owner: "the hours do not settle with the final report from the Shift — add this as a
  rule when testing hours"): every hours figure must settle with Tabit's FINAL report (the General summary of the detailed report,
  before breaks); the only allowed differences are the break rule and שבת/חג inside the 150% — `shared/hoursReconcile.js`,
  `tabit` + `tabitCheck` on every `/payroll/build` employee, the chat's table in Tabit's columns with a הפסקות column, and
  `node scripts/check_hours_vs_tabit.js --branch <id> --month YYYY-MM` before calling an hours answer right (`payroll_calc_rules.md` 2.9).
- **Open — security problems in the admin login** (reported, not fixed): plaintext passwords in `users.json`, which
  is tracked in git; `POST /auth/login` and `GET /auth/login` return the password and authKey; `POST /auth/register`
  writes `users.json` without a login; the cookie key and a static IV are hardcoded; `getUserKey` logs the key.
  Fix at least `/auth/register` and the password leak before sharing hq.allegrogruppo.com with managers.
