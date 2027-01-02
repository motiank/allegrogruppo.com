# CLAUDE.md — hq/ (Joya HQ)

Joya HQ: the AI headquarters of the Allegro group's restaurants, https://hq.allegrogruppo.com (planned). A separate
service in the Allegro repo (port 4300, own `package.json`, own phone app), next to `admin/`, `order_sys/`, `events/`.
The AI runner is `runner/`. Moved here from the tradewit repo on 2026-10-24.

Read `README.md` first — layout, data model, learning rules, permissions, deploy.

Rules for this folder:
- **Development uses the production DB** (owner 2026-10-24: "work on the production db always — even our dev
  environment"). The DB comes from the repo-root `.env` (production `allegro`), like every Allegro service;
  `hq/.env.local` doesn't override `DB_*`. Writes from dev are real: test with real data carefully. The smoke
  test, the eval-context script and the demo seed write fake rows, so they still refuse a non-local `DB_HOST`
  (run them only with a local MySQL set in the shell).
- **Users and their rights live only in the admin's JSON file** (repo-root `users.json`; owner 2026-10-24: users in
  JSON files, not the DB). Joya only reads it, never writes it, keeps no users table or file of its own, and checks
  passwords with the admin's `userApi.getUserKey`. Never copy the hashing code here.
- **No source data is stored here.** Sales, dish sales, employees, clock times and payroll come from the admin
  Local Data API through `src/services/source.js` only (never a new `joya_*` copy). Joya's tables hold only
  Joya's own records, linked to Allegro ids. A missing API is asked from the admin (`../local_api_readme.md`).
- Do not change admin code from here (`admin/` has its own uncommitted work); ask the owner, or write a prompt for
  the admin session.
- Keep the five kinds of data apart (source, recommendation, manager edit, approved decision, execution).
- Every string in both `client/i18n/*.he.js` and `*.en.js` (same keys). Hebrew is the default; RTL; phone first,
  boxes not tables. **The full window width with a small margin, and no horizontal scroll bar anywhere** (owner
  2026-11-28): no `maxWidth` on the shell or the chat; a table is `ui.js` `DataTable` (cells wrap, numbers never; a table
  still wider than its box becomes a card list by itself) — never a `nowrap` table in an `overflowX: auto` box. A page header that must stay in view while the page scrolls (the legal page's tabs, owner 2026-11-28) takes `Page sticky`: it sits under the app's top bar, whose height the shell publishes as the CSS variable `--joya-bar`. The main menu has three chat areas (stock and purchasing, manpower, performance).
- Numbers the AI shows come from `src/services/ai.js` calculations, never from the model. After a prompt change
  (`runner/hq-analyst.js`) run `npm run eval`. Model calls go through `claude -p` (subscription), never an API key.
- **Before building a new surface ask one question** (owner's review 2026-12-31: 20 of 52 re-requests came the same day after a
  deploy, most of them "I wanted it in the chat / on a page / both"): chat answer, page, or both — and does the page open by itself?
  Write the answer in the task's note. **Deploy checklist**: `node --check` on the changed server files, `npm test` + `npm run
  test:runner`, hq build when the client changed, then ONE live click on the deployed feature (ask the question in the chat, open the
  page) before telling the owner it is done.
- SQL: single-quoted strings (ANSI_QUOTES-safe). Logger: pino (`lib/log.js`).
- Tests: `npm test`, `npm run test:runner`; smoke test against a LOCAL DB with `scripts/fake-allegro.mjs` as the
  API (README → Tests). Commit only `hq/` files (and what the owner asks), conventional commits.

## Status (2026-10-24) — read before continuing

Built (all committed, `main` 747f140, deployed to the droplet — services `joya-hq` (:4300, User=twit, secrets in
`hq/.env`) and `joya-runner` (root, needs the logged-in `claude` CLI), nginx site + TLS for hq.allegrogruppo.com,
`/api/joya/ai/runner/` blocked from the internet):
- All source data from the admin Local Data API (`src/services/source.js`, 5-min memory cache). Menu and
  reservations from the API are postponed (owner).
- Locations: no Joya table — a location id IS the Allegro branch id; branches, names and companies come from
  Allegro `/branches`, "active" from `/status` (Beecomm orders in the last 60 days). Top bar: one picker (company, its restaurants indented; a question uses the choice, `request.scope`);
  demo restaurants in the "חברת דמו" company (from the fake API); inactive (closed) branches hidden from the picker.
- **Schema simplified (2026-10-24, owner): 27 → 10 tables.** In this phase: manpower plans, stock & purchasing,
  payroll checks. Tasks, inquiries and CSV imports were dropped. Config lists (roles, role aliases, staffing rules,
  per-location shifts + baseline) are JSON documents in `joya_settings`; a plan's / list's proposal, lines and edits
  are JSON columns on its row; recipes are `joya_menu_items.recipe_json`; learned patterns are computed when asked.
  Rule: a real column only where we query on it. README → "Tables".
- Main menu = three chat areas: מלאי ורכש (`/stock`), כח אדם (`/people`), ביצועים (`/performance`)
  (`client/pages/Area.js`, chat context `AREA` 1/2/3, suggestions while typing). Other pages keep their routes but
  are not in the menu. Settings is at the bottom for a chain admin.
- Manpower forecast (`src/lib/shiftModel.js`, calcs `shift_profile` + `staffing_forecast_week`): diners and
  deliveries per weekday × shift over 8 weeks (EMA, span 4 — owner 2026-10-24) (morning < 17:00 ≤ evening), per-role "diners per person" learned
  from the branch's own shifts (owner: learn the numbers, do not use fixed ones), kitchen roles count 1 delivery as
  1 diner, round to the nearest. Staff per shift comes from the admin's `/shifts/by-shift` (Tabit clock times, read
  daily from the Tabit Shift API since 2026-10-24; Jul–Oct 2026 loaded). Ratios per weekday when learned; rare
  roles (< minPresence) are not forecast; trainees count as staff (owner).
- Past shifts (calc `staffing_actual`, 2026-10-26): diners per person per role and shift from the Tabit clock times,
  and people vs "needed" by the branch's learned ratio (over / under-staffed shifts). Owner: use the Tabit shift data
  wherever it helps (forecast, waiters per diners…). Labor hours (`labor_summary`) already come from Tabit `/shifts/raw`.
- Payments (calc `payments_summary`, 2026-10-26): the Beecomm payments report (דוח תשלומים) per type and card brand,
  from the admin's `/beecomm/payments/stored` (table `bcom_payments_daily`, created on production 2026-10-26,
  backfilled from 2026-01-01, daily job `scripts/server/analoader/bcom_payments.js`). Days not loaded are missing, not 0.
  The weekly card forecast is `card_income_week` (credit cards = last week's VISA/MC/DINERS paid Wednesday; AMEX apart:
  1st–15th → the 2nd of the next month, 16th–end → the 8th; owner 2026-10-27).
- Bank (main-menu area BANK = context AREA 4, calcs `bank_summary` / `bank_transactions`, `src/services/bank.js`,
  2026-10-26): **chain admin only** (menu, route and calcs). Data = the bank files uploaded on the admin Upload page
  (`bank_transactions`), read from `/bank/transactions/stored`. An account belongs to a **company**
  (`shared/restaurants.json` `bank_accounts`; owner: Hapoalim 12-584-136663 = פסטה לינה). Some Hebrew in `details`
  is stored in reverse letter order by the bank file (the WRITE prompt reads it the right way).
- **Data map** (README → "Data map"): table → admin endpoint → AI calc. Card / Wolt income has two sources and the
  question's words decide (owner, 2026-10-26): sold at the register = Beecomm payments (`payments_summary`); received
  in the account = the bank. The menu area sets the default: PERFORMANCE → Beecomm, BANK → the bank (explicit words
  override); no area and unclear, or a comparison → both, given apart. Rules: PLAN prompt "Which source".
- **Weeks run Sunday–Saturday, always** (owner, 2026-10-27). "Last week" = the previous Sunday–Saturday week, "this
  week" = Sunday up to today; only "the last 7 days" is rolling (PLAN prompt, Dates). Code uses `getUTCDay() === 0`.
- Weekly / monthly tables: `group: "week" | "month"` on `payments_summary` and `bank_summary`; `cards_vs_bank` = Beecomm
  VISA + MC per Sun–Sat week vs Max's payout the next Wednesday (002… = VISA, 007… = MC, fee ≈ 1.6%), and AMEX per month
  vs American Express's payouts the next month (README → Weekly and monthly sums; 2026-10-27). The planner
  must use one grouped calc, never one calc per week.
- **Tips are not income** (owner 2026-11-03, a GLOBAL rule — keep): every Beecomm income amount is without tips.
  Beecomm's totals ALREADY have no tips — never subtract `service` from them (fixed 2026-11-03, it was subtracted
  twice): order `netTotal` has no tips (`serviceAmount` is on top); in the payments report the card rows include the
  card tips but the workers get them in cash from the register, so the cash row is lower by them (can be negative)
  and Σ(paid − refunded) = the Z total = dish sales (checked all branches, Aug 2026). `paymentsSummary` charges =
  paid − refunded (Beecomm "סה״כ"), tips apart in `service` / `totalService`; `card_income_week` amount = card
  charges − card tips, `tips` apart; `cards_vs_bank` uses the card charges with their tips (the bank gets them).
- **Progress and the stop button** (2026-12-26, owner: "instead of 'no answer' after 150 s the client asks for the status; the answer says in
  a few words what was done so far and what is left; a halt button is part of the progress notification"): the runner reports every stage
  to the hub (`POST /joya/ai/runner/:id/progress` → `meta_json.progress`, heartbeat every 10 s, refreshes `claimed_at`), the chat shows
  "בוצע / נותר" under the typing dots with a **עצור** button (`POST /joya/ai/requests/:id/halt` → `meta_json.halt`), the runner aborts
  within 10 s and answers "הופסק לבקשתך… בוצע: … לא בוצע: …" (ANSWERED, `meta.halted`). The Writer has a soft limit (150 s → "still
  writing" progress) and a hard one (7 min → the same short answer, `meta.timedOut`). `runner/README.md` → "Progress and the stop
  button". Deployed 2026-12-26 (`ef9348e`, with the VAT report and the several-months support: pull, hq build, `joya-hq` + `joya-runner`
  restarted; build `ef9348e-202612261118`). The two hub routes (progress, halt) were not exercised against the database before the
  deploy — the first long question with a click on עצור is the live check. **Fix** (same day, owner: "I clicked halt and nothing
  happens"): the hub's compute / file / document steps rewrote the whole meta at their end and erased the stop pressed during them —
  every meta write is now a `JSON_MERGE_PATCH` (`patchMeta` in `ai.js`); the runner's computation is interruptible (`abortable`), the
  assessment and the legal draft take the signal, and a stopped task ends the run instead of counting as a failed task. Deployed
  2026-12-26 (`371779b`, with `b116f0b` and `ce21e9d`: pull, `joya-hq` + `joya-runner` restarted, no build) — the first click on עצור
  during a long computation is still the live check.
- **The chat-experience review — the 5 improvements** (2026-12-31, owner: "review the history and the UI, find the 5 most important
  improvements, implement, test, deploy"; the review: 416 requests, the 8-turn Beecomm table loop #493–#503, the lost Excel #546/#547,
  32 assumed answers vs ~1 clarification, 8 cut-list admissions, "OAuth session expired" shown raw, no feedback): (1) **the memory of
  results** — the history items carry the stored results of the newest 3 earlier answers (`ai.js` `compactResults`, `HISTORY_RESULTS`),
  the Writer reuses them (`<history_results>`), the CEO may answer from them with fewer or no tasks (`reuse`), the attached file stays
  pinned to the chat (`ask` `attachmentFrom`, chip 📌), a dashed line marks where the AI's memory starts; (2) **ask instead of assume** —
  the CEO's clarification has tappable `options`, its defaults are `assumed` chips the user taps to change, `runner/team/glossary.js`
  holds the owner's words; (3) **never a cut list** — a result list cut for the Writer with no file → the runner makes the complete
  file itself (`cutLists` / `wantsRows`); (4) **failures and waiting** — Hebrew error kinds + "שלחו שוב" (`lib/chatErrors.js`), the
  runner's health pings and login-failure report → a chat banner (`runnerHealth` / `runnerStatus`, `GET /joya/ai/status`), a timer from
  the first second, ↻ = a new question (the old answer stays), × with a 6-second undo; (5) **feedback and transparency** — 👍 / 👎 with a
  reason (`feedback`, System page card, fed back to the CEO and the Writer through the history), a sources footer
  (`lib/answerSources.js`), `<capabilities>` in the Writer's prompt before any "there is no way"; (6, 2027-01-01, owner: "implement the fast path for the
  recurring reports too") **the fast path** — `lib/fastPath.js` `FAST_TYPES`: a question that names a known report type (bank recon, the
  VAT reports, the payslip files, staff changes, the dashboard, P&L…) with its period skips the CEO's triage and is written on the fast
  Writer model (`JOYA_FAST_WRITER_MODEL`, sonnet); not for a clarification reply, a follow-up / complaint, a file, or a missing period;
  `JOYA_FAST_PATH=0` turns it off; badge "מסלול מהיר"; (7, same day, owner: "reply to an answer like in WhatsApp — several rounds within
  one box; a clear distinction between the user's request and the team's reply") **replies and bubbles** — ↩ on an answer → `replyTo` on
  the next question → `meta.replyTo` / `meta.threadRoot`; the chat groups a thread into one box (`lib/chatMemory.js` `groupThreads`) with
  a tinted user bubble and a team bubble per round; the replied-to answer is always in the AI's history (`repliedTo`, with its results)
  and the CEO / Writer continue it. `runner/README.md` → "The chat-experience review". Tests `npm test`
  (`test_chat_ux.mjs`), `npm run test:runner` (60). Deployed 2027-01-01 (`0737553` + the fast path: pull, hq build, `joya-hq` +
  `joya-runner` restarted; live: "דוח מע"מ" → a clarification with 4 option chips in 14 s).
- **The department from the Tabit clock, Tabit's own totals next to ours, hours by rate** (2027-01-02, owner, about chat #624 "כל
  העובדים שעבדו ברעננה במטבח בדצמבר — מספר המיכפל ושעות לפי תעריף": "Nabaraj is missing, and the hours of אריק קוגן are wrong: 108.19
  vs 131.20"): (1) Raanana has two Tabit apps — 4212 = the kitchen's clock, 1198 = the floor's (`shared/restaurants.json`
  `tabit_shift_departments`); the admin's `/shifts/raw` now gives every row `app` + `department` (kitchen / floor / kitchen+floor) from
  the stored reports, so the `employees` and `clock_rows` calcs take `department: "kitchen" | "floor"` and a kitchen employee whose
  punches say only בלת"מ is in (Nabaraj punched on the kitchen clock; the Writer had judged "kitchen" by the role words). (2) Tabit's
  own month total counts a day punched twice (`error_code` overlap, two identical blocks) TWICE and a day with exits only as 0 — Arik's
  131.20 = our 108.19 + 22.12 and 31.12 counted again; `tabit_shifts` keeps every pair once. `/shifts/raw` `meta.people` carries
  Tabit's `hours`, `split` and the error days; the calcs show `tabitHours` / `overlapDates` / `noEntryDates` next to `hoursWorked`
  and the Writer must show both and name the days (manpower rules, glossary). (3) `payroll_files` employees carry `hoursByRate`
  (100 / 125 / 150, `rest150`, breaks) and `byRole` — the "שעות לפי תעריף" the owner asked for. (4) Payroll (owner, same day: "when
  calculating the limit for the 150% exclude Saturday and holidays"): `payroll_data[role].rest150` = the שבת/חג part of the 150% band;
  the 45-hour 150% limit (the extraction's warning and the מוגבל שעות cut, `shared/wage.js`) counts `h150 − rest150`; the pay is
  unchanged (`payroll_calc_rules.md` 2.8). NOTE for the bookkeeper: the payroll extraction takes Tabit's own day buckets, so a
  double-punched day (Arik 22.12: 23.83 h) is paid twice until fixed in Tabit — the shift issues name such days. Tests
  `node scripts/test_tabit_shift.js`, `test_payroll_tabit.js`, `test_wage_caps.js`, hq `npm test`, `npm run test:runner` (61). Deploy:
  pull, ROOT `npm run build` (Shifts.js uses `shared/wage.js`; back up `dist/`), `allegro-admin`, `joya-hq` + `joya-runner` restarted.
  **THE RULE WHEN TESTING HOURS** (same day, owner, about #625: "the calculation of the hours does not settle with the final report
  from the Shift — check the API of the final reports and compare it with the report in the chat; add this as a rule when testing
  hours"): the check found every figure of #625 tied to Tabit's final report (the detailed report's General summary, read live again
  from Tabit that day = the stored copy) — the only differences were the 0.5 h break per day over 7 h taken off the 100% column
  (sara 136.32 → 128.82) and חג folded into the 150% column (48.90 + 29.37 = 78.27), which the table did not show. Now
  `shared/hoursReconcile.js` (`reconcileHours`: ours.total + breaks = Tabit's total, h125 equal, the deductions off 100% / 150% add
  up to the breaks, rest150 = שבת + חג) runs in the admin's `/payroll/build` — every employee carries `tabit` (Tabit's own figures,
  before breaks) and `tabitCheck`, the month `issues.tabitCheck` — `payroll_files` passes them through, and the Writer shows hours by
  rate in TABIT'S columns (100% / 125% / 150% / שבת-חג / סה"כ בטאביט / הפסקות / סה"כ לתשלום) with one "תואם / לא תואם" line
  (manpower rules, glossary "הדוח הסופי של טאביט"). Before any hours answer is called right, compare it with Tabit's final report:
  `node scripts/check_hours_vs_tabit.js --branch <id> --month YYYY-MM` (reads the DB only, prints ours vs Tabit per employee and the
  verdict). Tests `node scripts/test_hours_reconcile.js`, `test_payroll_tabit.js`. Rule text `payroll_calc_rules.md` 2.9.
- **Update jobs from the chat** (2027-01-02, owner: "I want to initiate a cron job / update process from the chat, e.g. אנא עדכן טבלת
  עובדים מהשיפט"): `shared/jobCommands.js` holds the jobs (tabit_employees, tabit_shifts, tabit_rota, tabit_all, beecomm,
  drive_invoices — Hebrew label, what it does, trigger words, typical time) and `matchJobCommand(text)`: an update verb (עדכן / רענן /
  משוך / הרץ / טען / סנכרן…) + a job's words → `{ kind: 'run', job, params: { month? } }` (the most specific job wins; the generic
  "טאביט / שיפט" alone = tabit_all); "מה מצב העדכון" → `status`; "אילו עדכונים אפשר להריץ" → `list`. The admin runs them
  (`admin/server/modules/jobs.js`: the cron jobs' own functions, one at a time per group — the 06:30 Tabit cron goes through
  `start('tabit_all')` too, so the chat and the cron never overlap; the last 8 runs per job in memory with a Hebrew summary; Local
  Data API `GET /jobs`, `GET /jobs/state`, `POST /jobs/:key/run`, admin only). In `ask` (`src/services/ai.js`, chain admin, not inChat):
  the command is an INSTANT path with no model — the job starts through `src/services/jobs.js`, the row stays THINKING with
  `meta.job` + `meta.progress` (the chat's progress box and stop button; the runner skips rows with `meta.job`), `followJob` polls
  the admin every 3 s up to 4.5 min and writes the run's summary ("✅ … הסתיים (40 שניות)" + the names added), or "עדיין רץ ברקע —
  שאל מה מצב העדכון"; a stop click answers "ממשיך ברקע". Such rows are out of the history and the usage card like `choice` /
  `teamMap`. Joya routes `/joya/jobs[/state]`, `POST /joya/jobs/:key/run` (for a future card). Request map row `run-job`. Tests
  `node --test test/test_job_commands.mjs` (hq), `node --test scripts/test_jobs.js` (root; the jobs' work is stubbed — the real functions
  write the production DB). Deploy: pull, `allegro-admin`, hq build (the request map is in the client bundle), `joya-hq` + `joya-runner` restarted.
- **Every Beecomm payment type month by month** (2026-12-26, owner, after the Writer answered that the monthly payments report gives
  Ten Bis only as one figure for the whole period: "I want all the parameters by month from Beecomm"): every weekly / monthly row of
  `payments_summary` (`byPeriod[]`, `byPeriodTotal[]`) carries `types` = every payment type of that period with its charges (Wolt, תן
  ביס, מזומן, הקפה, Sodexo, מולטיפס…) next to the total, the card groups and the brands (`src/services/analytics.js` `periodRows`); the
  planner and Writer rules in `runner/team/parts/bank.js` say one calc over the range with group month, the month's figure from the
  period row. Deployed 2026-12-26 (`ce21e9d`, no build; live for Pasta Lina Sep–Nov 2026: three month rows, every type in each).
- **Invoices entered more than once** (2026-12-26, owner: "an API that pulls the invoices distinct and non-distinct from Hashavshevet with
  the count — so we know which invoice was inserted more than once and how many times"; after request #512 timed out: the Writer tried
  to find the pairs among 402 supplier invoices by eye): admin Finance API `GET /finance/invoices/duplicates` (one row per document =
  party account + number + amount, `count`, `extra`; `all=1` every document; `dateField=entryDate`) → calc `invoice_duplicates`
  (`src/services/finance.js`), planner rule "חשבוניות שהוזנו כפול" → it alone; `vat_input` carries `duplicates` as a second warning.
  README → "Invoices entered more than once". Deployed 2026-12-26 (`79f5991`: pull, `allegro-admin`, `joya-hq` + `joya-runner` restarted, no
  build). On production, October 2026 by the invoice date: 30 documents entered more than once (keyed in on 16–18 November); by the entry
  date (keyed in during October) only 3 — so "הוזנו באוקטובר" is read as October's invoices, `dateField=entryDate` only when asked.
- **The VAT report** (2026-12-26, owner: "short and detailed reports: VAT income (VAT output), VAT expense (VAT input), and the VAT
  report = output minus input"; calc `vat_statement`, chain admin): `src/services/vatStatement.js` runs `vat_report` and `vat_input`
  together, `src/lib/vatStatement.js` composes the net lines (incomeWithVat, outputVat = 18/118, expensesWithVat, inputVatPosted, toPay)
  per company and month with the two warnings; "דוח מע"מ" / "מע"מ לתשלום" now go to it (the income side is "הכנסות למע"מ"). The
  Writer's format in `runner/team/parts/finance.js`. README → "The VAT report".
  **Several months** (same day, owner: "a report over several months, calculation and results per month"): the three VAT calcs take any
  range of whole months in one calc and give every month on its own (`months[]`, `total[]` per month); the Writer shows a column per
  month and never a period sum unless asked; their task deadline is 3 minutes (`SLOW_CALCS`, `runner/runner.js`); Beecomm months are
  fetched 4 at a time (`source.js` `byMonth`).
  **Closed restaurants** (same day, owner: "very important — the VAT reports for April–June 2025 must include הרצליה"): `vatScope`
  takes every restaurant of the companies in scope, closed ones too, unless restaurants are named (the picker's company scope and the
  planner keep only the open ones). Beecomm holds Herzliya 2025-04-01 → 2025-06-21. Deployed 2026-12-26 (`d10bfe1`: pull, `joya-hq` +
  `joya-runner` restarted, no build; checked live before: Pasta Lina April–June 2025 with Herzliya in every month).
  **Wolt and תן ביס** (same day, evening, owner: "first pick all the income invoices for those customers, then check the archive for
  invoices missing from the books and add those; in 10bis only: no income invoice and no archive invoice → just use the Beecomm
  numbers"): each channel is a line of its own (`wolt`, `tenbis`; `lib/vatIncome.js` `channelLine`): the books' invoices of the channel
  first (a posting repeated exactly is counted once and named — November 2026 had every Wolt posting twice), plus the archive invoices
  with no match in the books (allocation number, else number + date + sum, like the tracking page); when the books post the channel as
  a monthly summary (`books.summaryPostings`, Pasta Lina's Wolt income accounts) nothing from the archive can be matched one by one,
  so the part of the archive total above the books' total is added by totals (`archive.missing.byTotals`; owner 2026-12-27, the
  November 2026 report had kept the books' 207,818 while the archive held 284,226: "it did not sum the Wolt from the archive") and
  `gapArchiveMinusBooks` (archive − books) is shown for the bookkeeper. תן ביס only falls back to the Beecomm payments; Wolt with nothing is 0 and
  said (so 2025 months now show Wolt 0 with the Beecomm amount named — before, the Beecomm Wolt payments stood in). README → "The
  income for VAT". The archive is read for wolt / וולט / תן ביס / 10bis. Deployed 2026-12-27 (`633bcfb`: pull, `joya-hq` + `joya-runner`
  restarted, no build; live before: Pasta Lina Sep–Nov 2026 in 13 s, the archive gap 10,904 / 6,386 / 76,408 for the bookkeeper).
  The by-totals rule (2026-12-27): live, Pasta Lina Wolt Sep–Nov 2026 = 369,498 / 290,606 / 284,226 (the archive totals; the books'
  summaries 358,594 / 284,220 / 207,818 plus the difference). Deployed 2026-12-27 (`c850966`: pull, `joya-hq` + `joya-runner` restarted, no build).
- **The input VAT** (2026-12-26, owner: "support creation of input VAT (detailed and non detailed): all the expenses from Hashavshevet,
  compared with the invoices archive; notify me about the invoices that are in the archive and not in Hashavshevet; then show the
  report"; calc `vat_input`, chain admin): the books' supplier invoices of the month by expense group (detailed: also per supplier;
  `invoices: true` = the rows, for the file), the posted input VAT (the real number; 18/118 of the expenses only as a reference), and
  the tracking match of the Drive archive against the books — archive-only invoices = the alert the answer opens with.
  `src/services/vatInput.js`, `src/lib/vatInput.js`; the Writer's format in `runner/team/parts/finance.js`. README → "The input VAT".
  Deployed 2026-12-26 (`cf1a41a`, with the income-for-VAT correction `97f4aae`: pull, `joya-hq` + `joya-runner` restarted, no build; checked
  live for Pasta Lina November 2026: 136 supplier invoices, 45 archive invoices not in the books — the alert works).
- **The income for VAT** (2026-12-26, owner: "refactor the income calculation for VAT"; calc `vat_report`, before: the Beecomm-only
  report of 2026-11-03 / 11-09): every number WITH VAT = Beecomm credit cards (each brand apart) + 80% of חבר (both "PRIVATE LABEL
  BRAND" brands) + the cash, the other Beecomm types ignored and listed; + the income invoices to Wolt of the month from the Drive
  archive; + every customer invoice of the month from the books grouped by the customer (the register postings and the Wolt income
  accounts of the books apart, not added); total, VAT 18/118 inside it, before VAT. `detail: true` = every brand, חבר full and after
  the 20% — the customers always one row per customer, never an invoice table (owner, same day: "the request is income for VAT; detailed
  — don't show me the invoices table"); `invoices: true` = the invoice rows, only when asked for them. The detailed report also shows
  Wolt three ways (owner, same day: "see the Wolt as it comes from Beecomm and from the accumulated invoices — the deduction of Wolt"):
  `wolt.beecomm` = Beecomm's Wolt sales (gross, in the Z), `wolt.total` = the Wolt invoices (the amount counted), `wolt.deduction` /
  `deductionPct` = the difference, what Wolt kept (deployed 2026-12-26, `b116f0b`, no build; live for Pasta Lina November 2026: Beecomm
  286,106, invoices 284,226, deduction 1,880 = 0.66%). `src/services/vatIncome.js`, `src/lib/vatIncome.js`, `src/lib/vatRules.js`; the Writer's
  format in `runner/team/parts/bank.js`. README → "The income for VAT". Deployed 2026-12-26 (`bc36eac`: pull, `joya-hq` + `joya-runner` restarted, no build; checked live
  for Pasta Lina, November 2026 — the three sources answered, 15 Wolt invoices, 6 customers).
- **The chat field's history and grey completion** (2026-12-03, owner: "remove the suggestions and the history-based list under
  the text field — a grey suggestion; ↑ / ↓ scroll the history prompts; typing searches the history and shows grey text, Tab
  turns it into the real prompt; separated by section: accounting, manpower…"): `client/HistoryField.js` (the textarea + a
  mirror over it with the typed text transparent and the completion grey; ↑ on the first line / ↓ on the last line step the
  history, Tab accepts, Esc hides; a non-prefix word match = a "Tab:" line above the field) used by `ChatArea.js` Composer
  (the dropdown menu is gone; the area's fixed `suggestions` only feed the completion) and `AskBox.js`; pure rules
  `lib/promptHistory.js`; history = `GET /joya/ai/history` (`ai.js` `questionHistory`: the user's distinct questions of that
  context kind + id, newest first, ≤ 300) merged with the page's items (`useQuestionHistory`). Tests
  `test/test_prompt_history.mjs`. Needs an hq client build on deploy.
- **Chat paging** (owner 2026-11-04): 10 questions per page, older on scroll up; a chat keeps its newest 100
  (`CHAT_KEEP`, older rows are DELETED on the next question). README → Asking in words.
- **Chat history** (2026-11-04, the owner felt "context is lost"): `buildContext` adds `history` (the last 3 answered
  questions of the same user + chat, last 3 hours; calcs + params, cut answers) → `<history>` in both prompts. Eval
  fixtures `h-*` take `history`. README → Asking in words.
- **Live chat sessions** (2026-11-08, owner: "keeping the session alive"): `runner/session.js`. Each chat (user +
  context kind + context id, GENERAL also + restaurant = `chat.key` from `chatOf` in `ai.js`) keeps one planner and
  one writer `claude -p --input-format stream-json` process alive; prompts go in on stdin, answers come back on
  stdout, turn after turn. Later turns send only the changed context (`sameAsBefore`), no `<history>`, and the
  planner gets `<previous_answer>`; the number check also accepts the session's earlier results. A session closes
  after 30 min idle, past 150K tokens, when the chat changed (`priorIds`: a question deleted / asked again /
  answered without it) or when a request fails; at most 6 live (~230 MB each process). Then the next question starts
  a new session from `<history>`. Env `JOYA_LIVE_SESSIONS` (0 = off), `JOYA_SESSION_IDLE_MIN`,
  `JOYA_SESSION_MAX_TOKENS`. Measured: first turn ~$0.09, later turns ~$0.005–0.02 and ~2 s per plan.
- **Performance menu** (owner 2026-11-04): only three suggestions — `month_vs_last_year`, `waiter_performance`,
  `daily_dashboard` (README → Asking in words). The dashboard is live only where the admin has the Beecomm backoffice
  key (`BCOM_BO_*`); the production server's `.env` does not have it yet → it shows the last stored day.
- **Manpower menu** (owner 2026-11-04): four suggestions — active employees and employee wages (`employees`, this
  month), the payslip Excel and the Micpal / Shiklulit file (`payroll_files`: last saved month, download buttons; files
  made by the admin's Local API `/payroll/tlush.xlsx`, `/payroll/import.xlsx`). README → Asking in words.
- **Calculate when it is needed** (owner 2026-11-08, the FIRST hard rule of both prompts, keep): the model never
  answers "אני לא מחשב סכומים בעצמי". DATA numbers come only from the calcs (never guessed); the ARITHMETIC on them
  (sum, difference, split "20 אלף ב-5 תשלומים" → 4,000, share, average, per unit, VAT) is the model's job, shown as
  "4,000 ₪ (= 20,000 ÷ 5)". `runner/verify.js` evaluates such brackets: all inputs known (or a count ≤ 12) and the
  result right → the result counts as verified; otherwise it is flagged as before. The planner fills op fields the
  same way (`repeat.count` for "N payments", amount = total ÷ count). Before this the model refused three times
  (requests #83, #90, #137). README → Asking in words.
- **Table totals** (owner 2026-11-03, keep): a table whose numbers add up ends with a "סה"כ" row; the system
  recalculates it from the rows (`fillTotals`), and a missing number in a table is 0 — except in an IDENTIFIER column (מס' עובד,
  מס' שיק, אסמכתא, code…; `IDENTIFIER` in `lib/answerTables.js`, 2026-12-03: people without a Micpal number showed "0"): never
  summed, a missing value stays "—". README → Asking in words.
- **Money in whole ₪** (owner 2026-11-04, keep): amounts are shown without agorot, cut down (`floorMoney` in
  `lib/answerTables.js`: runner before `fillTotals`, chat display, Excel). %, hours, counts keep decimals. Number
  cells in answer tables align like the text (right in Hebrew), not to the other side.
- **Team rules from the chat** (2026-11-01, owner: "instruct the chat for new rules to add to the team"): the chain
  admin writes a lasting rule in any chat → proposal `TEAM_RULE` → Apply → `joya_settings` 'teamRules' → given to the
  model in `<team_rules>` for every later request of that area (README → Asking in words). No new table.
- Answers may hold pipe tables → table component + Excel download per table (`lib/answerTables.js`,
  `/ai/requests/:id/tables/:n.xlsx`, owner 2026-10-27). Keep the table format in the WRITE prompt and the reader in sync.
- Beecomm "credit card" = VISA + MASTERCARD + AMEX + DINERS (+ ISRACARD, DISCOVER, MAESTRO, owner 2026-11-03) only; every other brand of the credit type = "members club"
  (owner, 2026-10-26) — except Mishloha ("אשראי - MISHLOHA"), its own group `mishloha` (owner, 2026-11-03: "it is
  not the same" as חבר). `payments_summary` returns `creditCards` / `membersClub` / `mishloha` (+ `…Total`); never call
  the whole אשראי type "credit card".
- Employees and wages (calc `employees`, 2026-10-26): names, location, roles, wage type, wage and the hourly rate per
  role (same chain as the admin Shifts page: role wage → employee wage → legacy `hourly_wage`; `hourly_min_*` / -1 = the
  minimum wage, `MIN_HOURLY_WAGE` or 35.4), read live from the admin's `/employees`. With `from`/`to`: only the people
  with Tabit clock times in the period (Allegro links a clock row to `employees` by clock id → roster phone → name),
  hours per role, and the clock names it could not link (`unlinkedClockNames`). Users with payroll access only
  (admin and restMngr, their own locations). No national ids or phones.
- Users: only the admin's `users.json` (admin → chain admin, restMngr → its `restaurants`; payroll for both).
- **The books** (2026-11-07, owner: admin only, in the existing הנהלת חשבונות area): 23 finance calcs in
  `src/services/finance.js` over the admin's Finance API `/finance/*` (`../finance_api_readme.md`; `source.finance()`),
  per company (only Pastalina is loaded), chain admin only (`FINANCE_CALCS` in `ai.js`), warnings shown beside the
  numbers (WRITE prompt "The books"). README → "The books". Eval 2026-11-07 (`joya-hq-1+d9d73484`): `f-*` 21/21, full run
  115 cases all pass (one real miss, labor % → `branch_costs`, fixed in the prompt; 15 cases failed once on a transient
  `claude` CLI update mid-run and passed on re-run). The INQUIRY fixtures and the prompt's `draft` line were removed. Open: the accountant's access (decision 1), the
  other companies' books (hash-sync), the accountant's check of the numbers (`not_validated`).
- **Statement compare** (2026-11-10, owner: "part of the chat", no menu item, no dialog): in the accounting chat (suggestion
  s18) the party's כרטסת (PDF / xlsx / csv) is attached with the paperclip (since 2026-11-14 only after the admin's recognizer
  said it is not one of the upload files — `FileDrop.js` `add({ forQuestion })`; deployed 2026-11-14, `b5ec42c`, hq build + `joya-hq` + `joya-runner`) → `POST /joya/ai/ask-file` → text in `meta_json.attachment` (`src/services/attachments.js`; PDF via `pdftotext` when
  installed, else `pdf-parse` — root dependency, Node 18 build) → the planner extracts the rows (PLAN "STATEMENT COMPARE")
  → calc `statement_compare` (`/ledger` + `shared/statementCompare.js`) → only the differences (WRITE "Statement compare").
  `ChatArea`: a PDF anywhere / an Excel in the accounting chat = the next question's attachment (chip), other files = the import flow. Tests `scripts/test_statement_compare.js`; eval `st-*`.
  Deployed 2026-11-10 (`7e38e6e`: poppler-utils installed on the droplet, root `npm install`, hq built, joya-hq + joya-runner restarted; the chat-only version `1c1ef3f` deployed the same day).
- **Priority cheques** (2026-11-11, owner: "a constant file, our history — use it when the books or the bank do not have the
  cheque's details, e.g. bank reconciliations"): `shared/priority_cheques.json` (from `scripts/data/priority-cheque.xlsx` by
  `scripts/priority_cheques_import.js`; 2,678 Pasta Lina cheques written in Priority, April 2025 – March 2026). The admin's
  cheque lookup names bank cheque lines from it when Hashavshevet has nothing (`payeeSource: "priority"`, report note), and
  calc `priority_cheques` (Finance API `/cheques/priority`; `cheques` got `number`) answers cheque questions; PLAN "A cheque
  by its NUMBER" plans both. README → "Priority cheques". Tests `scripts/test_priority_cheques.js`; eval `pc-*`. Deployed 2026-11-11 (`ff83715`, services restarted, no build).
- **Fixed files in Drive** (2026-11-11, owner: "one table of the Priority and Hashavshevet cheques, an Excel on the Drive, a fixed
  file updated all the time" → "no schedule, upon demand: a question about future cheques updates the file and gives the link"):
  `src/services/fixedSheets.js` + `upsertFixedSheet` (`sheets.js`) rewrite the same Google Sheet (found by
  `appProperties.joyaFixed`) on demand only — calc `cheques_file`, and every `cheques` calc with state future; record in
  `joya_settings.fixedSheets`; key `cheques` = Finance API `/cheques/all` (`admin/server/modules/chequesAll.js`). Button under
  the answer (`meta.file.fixed`), suggestion s19 (adminSuggestions 11). README → "Fixed files in Drive". Deployed 2026-11-11 (`0b74fba`, hq built, three services restarted).
  Same day: the file is a summary tab + a tab per month (day sums, month total — `chequeTabs`), and שקלפ without dates =
  today → the end of the third month ahead (`futureChequesRange`), read from `/cheques/all` so the post-dated Priority
  cheques count (README → "Future cheques by day"). Then: the file holds ONLY the future cheques of the asked window
  (`chequesWindow`; owner: "according to the user request, 3 months by default, only" — no history); name "שיקים לפרעון · Joya". Deployed 2026-11-12 (`3ffc85f`, joya-hq + joya-runner restarted, no build).
  2026-11-12 (owner): שקלפ always starts at the START of the current month, and every day carries the bank balance —
  real up to the last bank day (Finance API `/bank/balances`: the uploaded bank file, else Hashavshevet's bank lines;
  GREEN) and expected after it (the running balance minus the day's unpaid cheques and Joya's planned payments; RED):
  `futureChequesData` / `chequesByDay(rows, { balances, payments })` / `balanceSummary` in `finance.js`, shared by the
  `cheques` calc and the Drive file (`chequeTabs` with `byDay`, column יתרה, row `_tone`); the chat marks the cell with
  🟢 / 🔴 (`cellTone`, coloured in `AskBox.js` and the Excel download). README → "Future cheques by day, with the bank
  balance". Deployed 2026-11-13 (`0a229f0`: `allegro-admin` restarted, hq built, `joya-hq` + `joya-runner` restarted).
- **Files to Drive** (2026-11-09, owner): a plan `file` ({ kind: 'sheet', title, show, columns? }) when the user asks for a
  file, for a list too big for the chat (> ~150 rows) or for something to share → `compute` runs the calcs in export mode
  (`params.export`, `finance.js` `limitOf` / `EXPORT_MAX`), `src/services/sheets.js` builds a workbook from every list in
  the results (`src/lib/sheetTabs.js` `tabsOf`) and uploads it as a Google Sheet to the owner's folder `JOYA_SHEETS_FOLDER`
  with the invoice agent's login (accountant@, `INVOICE_DRIVE_*`); `meta_json.file` → one link under the answer
  (`SheetFile`); writer rules "FILE ANSWERS"; the table's Excel link stays as it was. Eval `x-file-*`. README → "Files to Drive".
  Deployed 2026-11-09 (`17809f0`: hq/.env on the droplet got the three settings, hq built, admin + joya restarted).
  **Outage 2026-11-30, 12:16–13:10 Israel time** (owner: "the service on the server returns 503 timeout"): a cash-flow Excel question made
  two tabs with the same base name LONGER than 31 characters; `tabsOf` appended " 2" and cut the name to 31, so the number was lost, the
  name never changed and the loop never ended — the hq process spun at 100% CPU, its accept queue filled and nginx answered 504 for every
  page (the runner and the legal agent logged "fetch failed" / 504 the whole time). Fixed in `sheetTabs.js` (the number stays inside the
  limit, cut from the base; test in `test_joya_lib.mjs`); deployed `147651a` (pull, `joya-hq` + `joya-runner` restarted, no build).
  How it was found: `kill -USR1 <pid>` opens the inspector on 127.0.0.1:9229, then a small raw-WebSocket script sends
  `Debugger.pause` and prints the call frames (the function names say where it loops).
- **Supplier invoices from the books** (2026-11-09, owner): calc `supplier_invoices` (`fin.supplierInvoices`, Finance API
  `/invoices?side=supplier`: date, `entryDate`, supplier, expense account, credit notes minus) — "חשבוניות ספקים שבספרים",
  "תאריך הזנה ותאריך הוצאה"; the planner never uses `missing_invoices` for it. Eval `f-supplier-*`.
- **The latest invoices the agent found** (2026-11-22, owner: "I want to ask the agent: show me the latest invoices —
  not the date of creation"): calc `latest_invoices` (`fin.latestInvoices`, chain admin only, in `FINANCE_CALCS`) →
  the admin's `/finance/invoices/drive-latest`: the invoice agent's Drive rows of every folder (the restaurant
  companies, the owner's other companies in his own Drive folder, `_unmatched`), newest FOUND first (`foundLocal`,
  Israel time) — never sorted by the invoice date. Not per company (no `companyKeys`), not the books. Params: `limit`,
  `days`, `since` / `until` (found days), `company`, `direction`, `mailbox`, `unmatched`, `q`. PLAN rule "THE LATEST
  INVOICES THE AGENT FOUND" (never `supplier_invoices` / `missing_invoices` for it); WRITE rule "The latest invoices
  the agent found" (a table by found time, no Drive links unless asked). Eval `li-*`. No client change.
- **The invoice archive in Drive** (2026-12-03, owner: "make sure the HQ has access to the invoices folder of Pastalina,
  understands the structure and is able to navigate"): the invoice agent's folder tree (`<company>/<expense | income>/<supplier
  or customer>/<invoice number>.pdf`, one `index.json` per company) through the admin's Finance API `GET /finance/invoices/drive`
  (rules `shared/invoiceArchive.js`: the level follows the params — nothing → the companies with counts per direction, a company →
  its parties, a party / a number / words → the files) and `GET /finance/invoices/drive/file/:id` (the PDF or picture, only ids in
  an index). Joya: calc `drive_invoices` (`fin.driveInvoices`, chain admin, in `FINANCE_CALCS`; rows carry `links.open /
  download` = `/api/joya/invoices/file/:id` and `page` = the archive page at that level; PLAN rule "THE INVOICE ARCHIVE IN DRIVE",
  WRITE rule "The invoice archive in Drive" — never write the links, `InvoiceFiles` in `AskBox.js` shows the page button and up to 8
  file buttons); menu item "ארכיון חשבוניות" → page `/invoices` (`client/pages/Invoices.js`: breadcrumbs company › הוצאה / הכנסה ›
  party in the address, company cards → party cards → a `DataTable` of files with Open / Download / Drive links, a search box over the
  whole archive, "how the archive is built" under the companies); routes `/joya/invoices/archive`, `/joya/invoices/file/:id`
  (`source.financeInvoiceFile`); accounting suggestion s20; strings `i18n/invoices.*.js`. Joya keeps nothing; the user needs no
  Drive access. Tests `scripts/test_invoice_archive.js` (admin), eval `di-*` 4/4. Deployed 2026-12-03 (`221172e`, hq build, three services restarted).
- **Supplier invoice tracking** (מעקב חשבוניות ספקים, 2026-12-03, owner: Drive on the right, the books on the left — number, מס' הקצאה,
  date, sum; the books' number from אסמכתא 2; match by the allocation number, else the number (3+ last digits) + date + sum; a
  dedicated page with a link from the chat; the unmatched below): page `/invoices/tracking` (`client/pages/InvoiceTracking.js`,
  chain admin; company picker, period, a search box that filters locally with `shared/invoiceTracking.js` `filterTracking`; a
  link on the archive page) ← `GET /api/joya/invoices/tracking` (`routes.js` → `finance.js` `invoiceTrackingPage` → the admin's
  Finance API `/invoices/tracking`). Calc `invoice_tracking` (`fin.invoiceTracking`, in `FINANCE_CALCS`; rows for the chat = the
  summary + a few unmatched rows + `page`; `AskBox.js` `InvoiceTrackingPage` shows the button; PLAN rule "SUPPLIER INVOICE
  TRACKING", WRITE rule "Supplier invoice tracking" — three lines, no tables unless asked "כאן בצ׳אט"). Not `missing_invoices`
  (the per-channel check keeps its own rule). Eval `it-*`. Needs an hq client build on deploy.
- **Missing invoices** (2026-11-08, owner): calc `missing_invoices` (`fin.missingInvoices`) = "which invoices are not
  booked yet", answered PER CHANNEL (`INVOICE_CHANNELS` in `finance.js`; the owner: Drive is the first channel, not the
  only one, and it must be transparent — the user asks about missing expense invoices and the Drive list is one part
  of the answer). Channel `drive` → the admin's `/finance/invoices/drive-check`: the invoice agent's Drive index matched
  with Hashavshevet by the admin (`shared/invoiceMatch.js`), flag `books.matched` written back into Drive (the owner:
  "access to the drive through the API on the admin"). PLAN routing (חשבוניות הוצאה שעדיין לא נרשמו / לא נקלטו / מהדרייב
  / מהמייל → missing_invoices, never customer_invoices / allocation_numbers); WRITE format "Missing invoices" (a part per
  channel, a closing line on the channels not connected yet). Eval `f-drive-*`, `f-missing-*`. The admin needs the
  agent's Google files (`INVOICE_DRIVE_CREDENTIALS`, `INVOICE_DRIVE_TOKEN`), else the channel answers "not available"
  with the reason. Deployed 2026-11-08 (`3cce655`; the rename to missing_invoices the same day).
- **System page** (2026-11-18, owner: "a system option in the main menu which displays this data" = the last update date of every
  source): main-menu item "סטטוס מערכת" (since 2026-12-04 below the separator, above "הגדרות"; was "מערכת" under Tools) → `/system` (`client/pages/System.js`, chain admin) ← `GET /api/joya/system/freshness`
  (`routes.js`, `source.systemFreshness`) ← the admin's `GET /local-api/v1/system/freshness` (`admin/server/modules/dataFreshness.js`:
  Hashavshevet copy, bank files, Tabit, Beecomm, Drive indexes, Priority file; state ok / late / stale per expected cadence; Hebrew
  notes comparing the sources). Needs an hq client build on deploy.
  **App update** (same day, owner: "every 1 hour the app should check for a new version = a new build; if there is one, suggest a
  reload dialog; an app update button in the System page"): `vite.config.js` defines `__JOYA_BUILD__` (git sha + minute) and writes
  `prod/version.json`; `server.js` `GET /api/version` (public, no-store); `client/version.js` (`useUpdateCheck`, `checkForUpdate`,
  `reloadApp`), `client/UpdateDialog.js` in the shell, the version card + button in `pages/System.js`. A deploy = a new build id, so
  every open tab offers the reload within the hour.
- **Bank reconciliation report in Joya** (2026-11-07): page `/accounting/bank-recon` (not in the menu — the chat answers it (suggestion 9 of the accounting area) and the buttons under the answer open the page;
  admin) showing the admin's report through `/api/joya/finance/bank-recon?format=html|xlsx|json` (Finance API
  `/finance/bank/report`), and the calc `bank_recon_report` (24th finance calc; buttons under the answer in `AskBox.js`).
  README → "The detailed bank reconciliation report". Eval fixtures `f-bank-recon-report*`, `f-bank-recon-sections`.
  **Filters** (2026-11-13, owner: supplier, type of movement, a name — in the chat and on the page, done by the API to save
  AI tokens): calc params `kind`, `party`, `q`, `amount`, `sections` (`src/services/finance.js` `bankReconReport`, PLAN rule
  "FILTERS of bank_recon_report", WRITE rule "A FILTERED report"); the page's pickers "סוג תנועה" / "ספק / מוטב" read
  `/api/joya/finance/bank-recon/facets`; the chat's link carries the filters to the page. The rules live in the admin
  (`shared/bankReconFilter.js`, `finance_api_readme.md` → `/bank/report` "Filters"). Eval `f-bank-recon-filter-*`. Deployed
  2026-11-13 (`c77cd4e`: root build, `allegro-admin`, hq build, `joya-hq` + `joya-runner` restarted).
  The supplier picker (searchable, red count = the supplier's bank moves missing from the books) deployed 2026-11-13 (`43c3a18`).
  Cheque lines in every bank list (bank_transactions, bank_open_items, the report's section 1) carry `payee` / `payeeSource`
  from the admin (Hashavshevet); the analyst writes "שיק <no> – <payee>" and "לא נמצא בחשבשבת" for `missing`.
  **Section 3ג + export (2026-11-18):** the report's `chequesStale` (stale cheques, `suggestedAction`, `bounced`) is passed in
  `bank_recon_report` (`sections.chequesStale`, `summary.chequesStale`); the page's selection mode posts its export to the relative
  "export" = `POST /api/joya/finance/export` (`routes.js`, `source.financeBankReportExport` → the admin's `POST /finance/bank/report/export`).
  Planner WRITE rule: name the 3ג count and sum, point to "בחירה" on the page, never invent moves.
  **Cards (כרטסת, 2026-11-18):** the admin's report rows now carry the account to book each line on; `finance.js` passes `card` ("name (key)"),
  `cardSource` and `employeesCard` (the one card of all employees) on the bank and cheque rows (`bank_open_items` passes the raw
  `counterAccount` / `counterName` / `counterSource` / `counterEmployee`); the planner's WRITE rule says "כרטסת: עובד (450001)" after the payee,
  "כרטיס העובדים" for the shared card and "לבדיקה" for `employee_guess`.
- **Bank moves missing from our books** (תנועות בנק חסרות בספרים, 2026-12-25, owner: "a new reconciliation tool; first the list of
  bank moves missing from our books: two boxes side by side — the right box has every bank move without a match_num: date, entity,
  card number, reference, sum, a checkbox per line; a click on a line fills the left box with the book moves that are candidates
  (same card; same reference or the book reference inside the bank one; same sum or ±5%; date ±2 weeks); when the user is sure there
  is no candidate he ticks the line; the ticked lines are exported as Hashavshevet moves to import, matched by the automatic
  reconciliation"): Tools menu item → `/accounting/bank-missing` (`client/pages/BankMissing.js`, chain admin; company / account /
  period pickers like the report page, summary boxes that double as filters — strong / weak / no candidate / no card —, a search box,
  the two boxes: the bank table with a checkbox, the card cell as an input when the line has no card or only a guess, the candidates
  table with "what fits" tags; an export bar with the format and the download) ← `GET /api/joya/finance/bank-missing` and
  `POST /api/joya/finance/bank-missing/export` (`routes.js` → `source.financeBankMissing` / `financeBankMissingExport` → the admin's
  Finance API `/bank/missing` + `/bank/missing/export`, `../finance_api_readme.md`). The rules (sum and date required; card and
  reference make a candidate strong; the shared employees card is a weak sign) are `shared/bankMissingMatch.js`, the data is the
  report's section 1 + section 2 + the open cheques (admin `bankMissing.js`); the file = `hashavshevetMoves.js` (money out: debit the
  card, credit the bank; money in the other way; the bank's reference and day). Joya computes and stores nothing. Request map row
  `bank-missing`, tool `/accounting/bank-missing`; strings `i18n/bankmissing.*.js`. Tests `scripts/test_bank_missing.js` (admin, no
  DB). Needs an hq client build + `allegro-admin` restart on deploy. Not yet: a chat calc of its own (the CEO links the tool from
  the request map), the second list the owner mentioned (the book moves missing from the bank).
- **Cheque archive** (2026-11-16, owner: use the Drive cheques folder's `index.json` to cut the "לא נמצא בחשבשבת" cases — all use
  cases): the admin reads the scanned-cheque archive (`admin/server/modules/chequeArchive.js`, root `CLAUDE.md` → "Cheque archive in
  Drive"). In Joya: `payeeSource` `image` ("(מהצ'ק)" — the name read from the picture) / `image_guess` ("? (מהצ'ק, לא ודאי)") on every bank
  cheque row and `image` / `hasImage` where a scan exists (WRITE rule in the bank-cheque paragraph; the report page shows 📷, the picture is
  proxied at `/api/joya/finance/cheque-image/:id` → Finance API `/cheques/image/:id`); calc `cheque_archive` (`fin.chequeArchive`, Finance
  API `/cheques/archive`: number, q, amount, books `missing` = the bookkeeper's work list, named false = the unsure / unnamed ones; PLAN
  rules "A cheque by its NUMBER" → three calcs, and "The scanned cheques … WORK LIST"); `statement_compare` adds `archiveCheque` to an
  onlyTheirs payment that a scanned cheque explains (same amount, within `days`); `/cheques/all` rows (the cheques file) may be
  `source` `archive` with `payeeGuess` / `image` (`fixedSheets.js` SOURCE_HE). Eval `ca-*`, `pc-number` (3 calcs). Deployed 2026-11-16 (`a046632`, no hq client build needed).
- **Legal** (משפטי, owner 2026-11-18: "a main menu item: legal; complete browsing and download of any file; the AI should address
  questions like what was the story with <name>, what was the verdict, the last decision, when is the next hearing"): main-menu area
  for the **chain admin only** (AREA 7 `LEGAL`; menu, routes and calcs). Data = the owners' court cases in the legal archive in Drive,
  through the admin's Legal API (`../legal_api_readme.md`; `source.legal()` / `source.legalFile()`); Joya keeps nothing. Page `/legal` = the
  section's plain chat (`pages/Area.js`, owner 2026-12-04); `/legal/manage` = "ניהול משפטי" under Tools (`client/pages/Legal.js`): tabs
  תיקים (search by a name in any spelling, a number or words; open / closed; whose archive) / דיונים (hearings ahead); `/legal/:number` = one case: story, verdict, last decision, hearings and every paper with
  Open / Download (`/api/joya/legal/files/:driveId[?download=1]`, proxied — no Drive access needed). Calcs (`src/services/legal.js`,
  `LEGAL_CALCS` in `ai.js`): `legal_case` (ONE case by `q` = a name or `number`: history, parties, verdict, lastDecision, nextHearing,
  key papers), `legal_cases` (the list), `legal_hearings`, `legal_documents`, `legal_document` (a paper's full text, by `documentId` or
  `number` + `which`). Prompts: PLAN "Legal" (one `legal_case` answers story + verdict + last decision + next hearing; a follow-up uses
  the case number), WRITE "Legal" (answer the question first, no legal opinion, one closing line that the summary was written from the
  papers; never write links — `LegalFiles` in `AskBox.js` shows the case and PDF buttons). The stories are AI-written from the papers; a
  closed case of Itzik holds only its opening paper and verdict (`partial`). Tests: `test/test_joya_lib.mjs` (access), admin
  `scripts/test_legal_archive.js`; eval `l-*` 10/10 (context kind `LEGAL`). Deployed 2026-11-18 (`313adb9`, hq build).
- **Legal update — the run summary** (2026-11-28, owner: "שגיאה: Joya: server error, 3 תיקים ו-277 מסמכים לא הצליחו"): `finish` / `agentReport`
  in `src/services/legalSync.js` store the summary through `compact` (the failure lists cut to 40 rows + `failedPapersCount` /
  `failedPapersWhy` per reason), never as a cut JSON string — 277 failures crashed the finish and left the run `open`. The System page
  card now shows WHY ("הסיבה: the site answered 403 (277)"). Test `test/test_legal_sync.mjs`. Fact: since 2026-11-21 every paper download
  from נט המשפט answered 403 to the extension (0 new papers in all 5 production runs); the case lists still come through.
  **The archive by the court login, one store by case** (2026-11-28, owner: "use the person logged in as the indicator of the correct
  storage; storage by the case number and an index per person"): no archive picker on the card. `start` makes a run WITHOUT a person;
  the page sends the extension the plans of every person (`GET /joya/legal/sync/plan` with no person → `{ plans }`, each with
  `probes` = cases only that person is a party of); after the login the extension opens a probe case of each archive — the one whose
  paper folder opens names the archive — and calls `POST /joya/legal/sync/:id/person` (`setPerson`; `siteUser` = the page's greeting,
  for the record). No match → phase `nomatch`, the run is `failed`. `putCase` before `setPerson` is a CONFLICT; `agentPoll` skips
  runs without a person. The owner's archive is one store (`~/legal/cases/<case>`, `~/legal/index.json` with `people` per case,
  `~/legal/catalog.json` read by the admin; `restructure.mjs` did the move on 2026-11-28, 1,486 duplicate papers to `~/legal/_trash`).
  **By the ID number first** (same day, owner: "when logged in I see my id number on the top — maybe we can use it"): the owner's
  `~/legal/people/<person>/person.json` `{ idNumber }` → `catalog.mjs` writes `peopleInfo.<person> = { idSalt, idHash }` (salted
  SHA-256, the number stays on his machine) → the plan carries `idHash` / `idSalt` → `court.js` `where` reads `idNumber` from the
  page head → `whoseLogin` hashes and compares, the probes only when that gives nothing. `siteUser` in the run = the greeting +
  `***` + the last 3 digits. Extension 1.2.1 (reload it).
  **The papers from the NEW interface** (same day, owner: the old interface refuses every download with 403; "collect all what is possible
  on the old site and then switch to the new site UI", one tab, one login): `background.js` reads every open case's list in the old
  personal area (phase 1, nothing fetched), then moves the SAME tab to the new interface (`court.js` `newUiLink`, else
  `NGCS.Web.Secured.LE/le/cases`) and asks its data service `/NGCS.Site.WebApi/documents?documentId=&startPage=&endPage=&caseId=` for
  each missing paper (`court_new.js`): the pages come as pictures → JPEG → one A4 PDF (`pdf_pages.js`, no library) → Joya as before.
  "no pages on the new site" = a paper only the old interface has (case-level papers: כתב תביעה, כתב הגנה…). Phase `switch` on the
  card. Extension 1.3.0 (reload it). First real run still to confirm: the ids are shared by both interfaces, the link's address.
- **Bank update from the bank site** (2026-11-22, owner: "the same way we have with the legal"): a card on the System page
  (`client/BankUpdate.js`) for a Chrome with the Joya browser extension (`../joya-extension/`, one extension for the legal and the bank
  jobs — progress messages carry `job`); `src/services/bankSync.js` = a pass-through to the admin's `/local-api/v1/bank/sync/*` with the
  admin rights in the `X-Joya-*` headers + `runs.json` (`JOYA_BANK_SYNC_DIR`, default `~/.joya-bank-sync`); routes `/joya/bank/sync/*`
  (chain admin). Joya stores nothing: the admin writes `bank_transactions` and the Drive cheque archive. README → "Bank update from the
  bank site". Tests `test/test_bank_extension.mjs` (in `npm test`). Needs an hq client build on deploy. Deployed 2026-11-22 (`3ebc271`).
- **Beecomm update on demand** (2026-11-22, owner: "add the update button to the Beecomm as well — to initiate the update process on the
  server"): card `client/BeecommUpdate.js` on the System page → `/joya/beecomm/sync/{state,start}` (chain admin) →
  `src/services/beecommSync.js` → the admin's `/local-api/v1/beecomm/sync/*` (`admin/server/modules/beecommSync.js` runs the nightly
  loader `scripts/server/analoader/index.js` as a child process, one at a time, shared with the admin's 06:00 cron). The card polls while
  a run goes on and reloads the freshness table at its end. README → "Beecomm update on demand". Needs an hq client build on deploy.
  Found the same day: the production server never loaded Beecomm (no `BCOM_BO_*` in its `.env`, the cron failed every night) — the
  owner's machine did it at 06:00; the settings were added to the droplet on 2026-11-22 and the server loads from then on. Deployed 2026-11-22 (`cc69f61`: pull, hq build, `allegro-admin`, `joya-hq` + `joya-runner` restarted; `/beecomm/sync/state` answered on the droplet).
  **2026-11-28:** Beecomm's gateway refuses the server's address (403), so the server's load is off (`BEECOMM_SYNC=off`, the card says so,
  the owner's machine runs the nightly job) and the card got "עדכן דרך הדפדפן": the extension (1.1+) fetches Beecomm's answers in the
  browser with a one-hour token from the server and the admin loads them (`/api/joya/beecomm/sync/ext/*`, README → "Beecomm through the
  browser"). The card listens to window messages with job `beecomm` like the bank card.
- **Cheque pictures as cards** (2026-11-23, owner: "if I asked for cheque images, display them on a card list with the options
  to copy and share"): `client/ChequeCards.js` under the answer (`AskBox.js`), `lib/chequeCards.js` picks the pictures = every
  calc row with `imageId` (now passed on the bank rows, the report's cheque rows, the cheques file rows and `archiveCheque`),
  shown when calc `cheque_archive` ran or the question has picture words — since 2026-11-28 (owner: "when displaying bank pages add
  the cheque image when applicable") shown under EVERY answer with pictures, and the שקלפ page shows a thumbnail on a paid cheque
  line (`ChequeThumb`, icon mode = the small 📷 of the recon page). Copy = the PNG to the clipboard (else caption + link),
  Share = the share sheet with the file (else download), tap = full size. Prompt: PLAN "The scanned cheques" (the pictures of a
  payee → `cheque_archive` q), WRITE ("התמונות מוצגות למטה", never a link). Tests `test/test_cheque_cards.mjs`; eval
  `ca-pictures-*`. README → "The pictures as cards in the chat". Needs an hq client build on deploy. Deployed 2026-11-23 (`c69f7c5`: pull, hq build, `joya-hq` + `joya-runner` restarted; `/api/version` serves the new build).
- **The picker scope in the prompts** (2026-11-23, owner: "tell Claude that the prompt refers to this restaurant or company
  unless it is specified differently"): `runner/runner.js` `scopeLine(ctx)` → a `<scope>` block in the plan prompt (before
  `<context>`) and the write prompt (after `<request>`), every turn, also in live sessions: the restaurant (`scope.location`,
  new on `scopeOf` in `ai.js`) or company by name with its locationIds, and the rule; PLAN "Locations" rule and a WRITE rule
  (name it in the first line). Test in `runner/test/runner.test.js`; eval `g-scope-*`. README → "Asking in words" (the picker).
- **The התאמת כרטסות page** (2026-12-02, owner: "a dedicated interface like the bank recon for the supplier / customer כרטסת
  reconciliation: the answer opens the page or links to it; a filter tool and sections: on our side and missing on theirs, the
  opposite, common"): `/accounting/statement-recon?request=<question id>` (`client/pages/StatementRecon.js`, chain admin) ←
  `GET /api/joya/finance/statement-recon` (`src/services/statementRecon.js`: the question's stored `calcs_json`, nothing computed
  again; without `request` the list of past comparisons). `shared/statementCompare.js` returns the matched pairs too (`matched`);
  the calc stores them in `pageOnly` and `compute` strips every `pageOnly` field from the runner's copy (the model never sees
  them). The chat opens the page by itself (`AskBox.js` `toolHref`, a fresh answer once) and shows a reopen button
  (`StatementReconPage`); WRITE rule "Statement compare": three short lines, no tables unless asked "כאן בצ׳אט". Pure helpers
  `lib/statementRecon.js` (sections, filters, totals), tests `test/test_statement_recon.mjs`, `scripts/test_statement_compare.js`.
  **Our cheque lines** (2026-12-02, owner: "on our books I see שיק, 0 or the cheque number, sometimes only 0 — make sure it is שיק
  and the number"): the books' description of a cheque is "שיק", "שיק.", empty or "שיק 12036", and Hashavshevet's trans_type is
  often "0" — `lib/statementRecon.js` `chequeNumberOf` (a payment line, a 1–7 digit reference, empty / "0" / a cheque word) turns
  the words into "שיק <number>" (`oursCheque`; on a pair it follows their words), the details filter groups them under one "שיק",
  and a type "0" is dropped. Their side's words are never changed.
  **The direction column** (same day, owner: "in the common section a type column cannot be — one side's credit is the other's debit;
  a direction column: invoice or payment"): the kind column is "כיוון" with "חשבונית" / "תשלום" in every section (the kind is
  already direction-free: a charge is an invoice on both sides, a payment or credit note lowers the debt on both).
  **אסמכתא 2** (2026-12-03, owner): our ledger lines now carry `reference2` (Hashavshevet's אסמכתא 2 — on a supplier invoice the supplier's
  invoice number, while `reference` is often 0): `shared/statementCompare.js` `numberFits` pairs their document number with either one, and
  the page shows אסמכתא 2 when אסמכתא 1 is 0 / empty (`lib/statementRecon.js` `refOf`; a cheque number is still read from אסמכתא 1 only).
  The writer rule (`runner/team/parts/finance.js`, "The books") adds the column "אסמכתא 2" to any books table that has it.
  Needs an hq client build on deploy. README → "The התאמת כרטסות page".
- **The icons on top of every table** (2026-12-02, owner: "small icons on top of every table — copy: the HTML of the table with the
  style embedded so I can paste it in an email; xl: download an Excel file; google sheet: create a sheet in Drive on click and open
  it in a new tab"): `shared/tableTools.js` `tableTools()` — ONE self-contained browser function (no imports: it is inlined with
  `toString()` into the bank reconciliation HTML by `shared/bankReconHtml.js`, and used by React) that reads the table AS SHOWN
  (`data-label` on a th, `data-f` on a td win; widgets, images and `[data-nocopy]` dropped; colSpan padded): copy = text/html with
  the background REALLY SEEN behind every cell and the table written in (`bgOf`: an opaque own background, a translucent one blended
  over the ancestors', the page's, else white — Joya is dark with light text and an email is white; owner 2026-12-03) and
  the computed styles written inline + text/plain (tabs); Excel = `POST /api/joya/tables/xlsx`; sheet = the tab is opened IN the
  click, then `POST /api/joya/tables/sheet` (Drive upload, sheets.js) sets its address. Server `src/services/tableExport.js` +
  pure `shared/tableExport.js` (shown texts → numbers / dates, tests `test/test_table_export.mjs`). React: `client/TableTools.js`
  (`TableTools forRef`, `TableWithTools` wrapping one table); `ui.js` `DataTable` shows the bar by default (`tools={false}` hides,
  `tools={{ title, xlsxHref }}` tunes — the chat's tables point the Excel icon at the answer's own file, the old text link is gone);
  the התאמת כרטסות page (summary + the four sections), the שקלפ page and the bank reconciliation frame (Joya adds
  `data-table-api` to the served HTML; the admin's own page gets the copy icon only). Needs an hq client build on deploy.
- **Employee numbers in the payroll software** (2026-12-02, owner: "add an API to cross an employee name with its Micpal number,
  and let the HQ use it"): admin Local Data API `GET /employees/payroll-numbers` (`admin/server/modules/payrollNumbers.js`, pure
  cross + name search over `payroll_soft_ix` × `employees`; registered BEFORE `/employees/:employeeId`) → `source.js`
  `payrollNumbers` → calc `employee_number` (`ai.js` `employeeNumber`, payroll access; planner rule "The employee NUMBER",
  WRITE rule "Employee number"); `employees` rows carry `payrollNumber`. README → "Employee numbers in the payroll software".
  Tests `scripts/test_payroll_numbers.js` (no DB). No client change; `allegro-admin` + `joya-hq` + `joya-runner` restart on deploy.
  **The number on every list + manpower changes** (2026-12-03, owner: "when asking for manpower changes (the ones who left and the
  new ones in the last month) provide only the name and the Micpal number … on every request for an employee list we must receive
  the Micpal number if it exists — always"; request 399 had 17 leavers and one number: the rows carried only `hasPayrollNumber`
  and the cross list was cut at 500): every `employees` row carries `employeeNumber` / `numberBy` / `payrollSoftware`
  (`ai.js` `payrollNumbersOf` = the cross list's linked rows, `lib/staffChanges.js` `numberOf`: the row's own ID link, else
  the cross link by ID, else by the name = a guess) and the WRITE rule adds the column "מס' עובד במיכפל / בשקלולית" to EVERY
  people table. New calc `staff_changes` (`{ locationIds?, month? }`, default the last full month): `peopleWhoWorked` for
  the month and the month before (Tabit clock times) → `diffWorkers` → `left` / `new` rows with name + number; PLAN rule
  "MANPOWER CHANGES" (one calc, never two employees calcs or employee_number), WRITE rule "Manpower changes" (two tables of
  exactly two columns). Tests `test/test_staff_changes.mjs`; eval `a-staff-changes-*` 3/3, `*emp*` 4/4. No client change.
- **The bank lines page** (תנועות בנק, 2026-11-28, owner: "a small 📷 icon in the details column as on the bank reconciliation page; a
  bank page with filters by name (details), type of action and an extended date filter; totals of the in and out columns when filtered"):
  menu item → `/bank/lines` (`client/pages/BankLines.js`, chain admin) ← `GET /joya/bank/lines` (`src/services/bank.js` `bankLines` over
  the admin's stored bank rows; `lib/bankLines.js` facets / filters / totals). README → "The bank lines page". Tests
  `test/test_bank_lines.mjs`. Needs an hq client build on deploy.
- **The שקלפ page** (2026-11-22, owner: "a convenient UX for the שקלפ … list forward the daily cheques or expenses like known bank
  payments (הוראות קבע) by date; a click on the date opens a card with the cheques and orders of that day; move month by month"):
  menu item "שיקים לפרעון" → `/cheques` (`client/pages/Cheques.js`, chain admin): one month per view, a row per day, a card per
  day, ‹ / this month / ›. `GET /joya/cheques/month?company=&month=` → `chequesMonth` (`src/services/finance.js`; `futureChequesData`
  got `bankPayments: true`, `chequesByDay` passes `kind` / `paid` / `expected` / `late` on the payments). The **known bank payments**
  = `src/services/standingOrders.js`, learned from the bank file's 515 / 469 lines (≥ 2 of the last 4 months → expected on the usual
  day with the last amount; real lines where the bank covers the day; `late` when the day passed without a line, never deducted).
  The chat's future-cheques answer shows a button to the page (`AskBox.js` `ChequesPage`, WRITE rule). README → "The שקלפ page".
  Tests `test/test_standing_orders.mjs`. Needs an hq client build on deploy. Deployed 2026-11-22 (`cc9b78d`: pull, hq build, `joya-hq` + `joya-runner` restarted).
- **Two links first for שקלפ and bank-move questions** (2026-11-28, owner: "show it in the designated page by providing the link, and
  another link 'show it here in the chat'; the immediate answer is 2 links"): `ask` in `src/services/ai.js` answers such a question at
  once (no AI) with `meta.choice = { kind: cheques | bankLines, path }` — the words and the month in the question are read by
  `lib/pageChoice.js` (pure); the chat shows the page button and "כאן בצ׳אט" (`AskBox.js` `PageChoice`), the latter re-asks with
  `inChat: true`. Chain admin only, not with a file attached, not for a reconciliation request. The old automatic jump to the שקלפ page
  after a chat answer is gone (`toolHref` keeps only the reconciliation report). README → "The page or the chat — two links first".
  Tests `test/test_page_choice.mjs`. Needs an hq client build on deploy.
- **Payments** (תשלומים, owner 2026-11-07): a main-menu area for the chain admin — the planned bank transfers of a
  company in Joya's own table `joya_payments` (created on production 2026-11-07; `sql/add-joya.sql`). Page `/payments`
  (`client/pages/Payments.js`) = a read-only board (today / this week / 30 days / all, totals, "bank loaded up to") + the
  area's chat (AREA 6). Everything is said in the chat: planner field `payments` (add / move / amount / cancel,
  `CHANGE_FORMATS.PAYMENTS`; forward dates, week-of-month windows 1–7 / 8–14 / 15–21 / 22–end, monthly series) →
  `payments.checkOps` → proposal `PAYMENT_OPS` → Apply → `applyOps`; reading = calc `payments_due`. **PAID only from the
  bank file** (`matchWithBank`: 485 transfers / 515 standing orders, same amount, −7…+21 days, the payee's name after
  "לטובת:", else the only candidate; unclear → the board's confirm button). Transfers only, no cheques. The board's grid
  has a free `side` slot for the cash-flow panel (next). README → "Payments". Tests `test/test_payments.mjs` (20); eval `p-*`
  13/13; full run 131/133 at concurrency 2 (one JSON glitch passed on rerun; `f-bank-recon-sections` had drifted to
  bank_open_items ×2 → the report rule now says "both sides at once → bank_recon_report alone", 3/3 after). The planner
  writes `dueWeek` as numbers { year, month, week }: a quoted "YYYY-MM" inside the object lost its closing quote every time.
  Deployed 2026-11-08 (`63218b2`; hq build + joya-hq and joya-runner restarted); owner's click-through still open.
- **The AI team** (2026-12-03, owner: "extend the team: a GM, an accounting team — CPA, accountant, payroll accountant — experts in
  the Israeli rules, and a legal team — criminal, business and tax law; best results, the most efficient token usage, use the
  models with care"). Usage review first (production `joya_ai_requests`, 306 questions / 5 users / $40.75 in 6 weeks, $0.134 and
  19 s a question; accounting 44% of the questions at $0.166; legal $0.254; 25% of the answers with unverified numbers; 6 of the
  last 8 "stock" questions were bank questions). Decisions: router on Haiku (only when the rules give nothing), data on Sonnet as
  before, **Opus only for an expert's assessment**; the lawyer MAY give a general legal assessment, labelled, with a fixed closing
  line (the old "never add a legal opinion" stays for the archive's data answer); the team is invisible — the words choose the
  member, a badge under the answer, one new menu item מנכ"ל (AREA 8 `GM`, chain admin) for cross-area questions.
  Members (`runner/team/roster.js`): `gm` (every part and calc = the analyst of before), `bookkeeper` (bank, finance, payments),
  `cpa` (+ `knowledge/cpa.md`), `payroll` (manpower, performance + `knowledge/payroll.md`; payroll access), `lawyer` with a
  speciality criminal / business / tax (+ `knowledge/lawyer-<speciality>.md`); cpa and lawyer chain admin only. The prompt text
  moved to `runner/team/shared.js` + `parts/{bank,finance,manpower,performance,legal,payments}.js` (a pure move, bullet by bullet —
  `hq-analyst.js` re-exports the GM's build); every calc has a `group` (`lib/calcGroups.js` → `catalogue()`), a member's planner
  sees only its groups + general (bookkeeper 42 of 74 calcs, payroll 19, lawyer 8). Routing `lib/teamRouter.js` (pure; address →
  domain words, legal first, then books / bank / cheques over employee words, then manpower, then performance / stock; advice words →
  `mode` advice / both and `depth` explain / assess; no word → the chat's last member, else the area's default) → `runner/team/router.js`
  (Haiku) → GM. The opinion step `runner/team/advisor.js` (mode advice = alone, both = after the data answer; assess on
  `JOYA_ADVICE_MODEL` opus with thinking, explain on `JOYA_EXPLAIN_MODEL`; `JOYA_ADVICE_PER_USER_PER_DAY` 40 then the explain model);
  the knowledge files are DRAFTS marked "טרם נבדק" — the owner's CPA and lawyer must check them. Meta: `team` + `models` (one row per
  model step with its cost); badge `client/AskBox.js` `TeamBadge`; System page card `TeamUsage` ← `GET /joya/ai/team/usage`
  (`ai.js` `teamUsage`); live sessions per chat AND member. `chatHistory` items carry `role`. Replay of the stored questions
  `node runner/scripts/route-replay.mjs` (read only): 304 questions, 100% by the rules, 99% agree with the calcs that ran. Tests
  `test/test_team_router.mjs`, `runner/test/runner.test.js` (team cases), `npm run eval` routes each fixture and plans with the
  member's prompt (`--role=gm` = the old single prompt, `--calcs=all` = the member's prompt with every calc). Eval 2026-12-03 with
  the members' prompts: 182/186, then the 4 misses re-run — 3 were the bookkeeper losing filter params with the bank part BEFORE the
  books part (fixed: a member's parts come in its own order, the books first), 1 flaky; `f-*` 45/45, `di-*` 4/4, `x-*` 6/6 after.
  Needs an hq client build on deploy; the runner's `claude` login must have Opus and Haiku. `runner/README.md` → "The AI team".
  **The team describes itself** (2026-12-04, owner: "transparent — if I'm asking to map the team it should answer, and even use graphics"):
  `lib/teamMap.js` (pure; `MEMBERS` = the public facts the roster spreads into `ROLES`, `isTeamQuestion`, `teamMapAnswer`) → `ai.js` `ask` answers
  a team question at once with the text and `meta.teamMap` (+ `meta.team` = GM, mode `team`), no model, not in the history or the usage card;
  the chat draws the team (`client/TeamMap.js`, SVG, full width); each member's prompt opens with its role and the shared prompt says to
  name it when asked. GM suggestion s6. Test `test/test_team_map.mjs`. Needs an hq build + `joya-runner` restart (prompt versions changed).
  **The analytics team** (2026-12-04, owner: "an analytics team that can address performance questions about finance, manpower, inventory
  and procurement; familiar with the Beecomm API, the shifts, the bank; can talk with the accountant team"): the member `analyst` (אנליסט/ית,
  team `analytics`, every user): parts `analytics` (new, `runner/team/parts/analytics.js`: the sources it knows — Beecomm, Tabit, the bank file,
  the books, the order lists — the KPI formulas and which calc gives each input, the books' lag and the VAT basis, the answer format: one
  finding line, a KPI table, 2–4 bullets, a sources line with dates) + performance + bank + manpower; calc groups performance, stock,
  manpower, cards, bank PLUS seven books' analysis calcs by name (`MEMBERS.analyst.calcs`: finance_status, pnl, branch_costs,
  sales_vs_books, spending, cash_position, supplier_invoices — `calcsFor` adds named calcs); knowledge `analyst.md` (KPI definitions,
  sector reference ranges marked לבדיקה, the sources' limits; a draft). Routing (`lib/teamRouter.js`): sales / performance / stock /
  purchasing words, mixed manpower-performance questions and the analysis words (prices, margins, trends, KPIs, food / labor cost, per
  branch, "why did it fall") → the analyst, also next to a books or bank word — unless the question is about the bookkeeper's own things
  (`BOOKS_ONLY`: cheques, reconciliation, כרטסת, invoices, bank lines, transfers) which stay the bookkeeper's; PERFORMANCE and STOCK areas
  default to the analyst; the GM keeps the GM area, addresses and the questions no expert owns. **Talking to the accountants**: an analysis
  question that asks for a judgement about the books or tax gets `route.adviser = 'cpa'` — the analyst plans and writes the data, the
  CPA's advisor prompt and knowledge write the assessment on it (`runner.js` `advRole`; only when the user may ask the CPA, else the
  analyst's own); `meta.team.adviser` / `adviserBadge`, badge line "בהתייעצות עם רו"ח". The Haiku router knows the analyst and `adviser`.
  The chat's object routes before the words (`contextKind`): a STAFFING_PLAN chat → payroll, an ORDER_LIST chat → the analyst (the eval's
  `s-forecast` went to the analyst by its diners word and lost the plan's forecast calc). Replay (2026-12-04, 307 questions): 100% by
  rules, 98% agreement; the analyst takes 61 of the stored questions (the GM none). Eval of the analyst's fixtures the same day: `g-*`
  45/45, `p-*` 25/25, `s-*` 33/33, `h-*` 6/6, `o-*` 7/7 (one fix on the way: "why did income fall" → sales_summary once on the later
  period, nothing else — the analytics part says so now). Tests `test/test_team_router.mjs`, `test_team_map.mjs`.
  **The CEO flow** (2026-12-05, owner: "the CEO accepts the user prompt, is familiar with the chat history, his goal is to address the user
  request; analyses it against the history and can prompt the user for clarification or missing data; assembles the relevant team
  members — a task per member — sends them to work, waits no more than 1 minute, collects and merges, removes redundant answers, can
  decide on another run; sends the complete data to the Writer, a new agent that organizes the answer clearly"): `runner/runner.js`
  `handle` = CEO triage (`runner/team/ceo.js`: `ceoSystemPrompt(access)` lists only the members the user may ask; `ceoPrompt` = history +
  scope + request + the word rules' hint; `normalizeTriage`; JSON `{ clarify, tasks[], note }`) → a clarification posted at once
  (`meta.team` role `ceo`, mode `clarify`; never twice in a row — the history's last role `ceo` blocks it) → `runTask` per task in parallel
  under 60 s (`withDeadline`; the member's plan with `request.question` = the task and the user's words in `<task>`, compute with
  `merge: true` from the second task on — `ai.js` `compute` appends the results and keeps the first proposal — the expert's assessment
  on the results, before the Writer) → the CEO's merge (`mergePrompt` / `normalizeMerge`: drop, next ≤ 3, note; only when > 1 task or
  a failure; `MAX_ROUNDS` 2) → the Writer (`runner/team/writer.js` `writerPromptFor(members)`: SHARED + `WRITER_RULES` + the members'
  WRITE parts, one TriageModel per set; `<tasks>`, results tagged by task, `<ceo_note>`); a single pure explanation skips the Writer;
  the runner appends a missing assessment title / closing line; all tasks failed → the request fails. `session.js` `withWriter: false`
  (planner-only live sessions) + `setLastAnswer`. `index.js`: `ceo(access)` per allowed-member set (`JOYA_CEO_MODEL`, fable since 2026-12-26 — sonnet before, thinking
  off), `writerFor(members)`, no Haiku router. Badge: the member, or "מנכ"ל עם אנליסט/ית, רו"ח"; modes `clarify`; steps `ceo` / `merge`
  on the team card; the team map text and drawing show the flow. Live check of the triage 2026-12-05: 5 of 5 sensible (see
  `runner/README.md`). Tests `npm run test:runner` (34). Needs an hq build + `joya-hq` (compute) + `joya-runner` restart.
- **The Writer's complete answer + its Excel skill** (2026-12-26, owner: "the writer should have an extended Excel skill, be exposed
  to the chat history and compose a professional answer that addresses the user request; partial answers send the user into an
  endless loop"): `runner/team/writer.js` `WRITER_RULES` (address every part of the request, the history as memory — a repeated
  question gets what the earlier answer lacked, never the same answer again —, complete lists up to 150 rows, the professional form);
  the Writer may end its answer with `[[file: {"title", "columns"}]]` → the runner asks the hub `POST /joya/ai/runner/:id/file`
  (`ai.js` `fileForAnswer`: the request's calcs run again in export mode, `createSheet`, kept in `meta_json.file`, shown by `SheetFile`
  like a planned file; a failure adds one line to the answer). The hub's history = the last 8 questions of 12 hours, answers cut at
  4,000 chars (`HISTORY_*`); the planners read the last 3. **The Writer signs the answer off** (same day, owner: "if the answer is
  not correct or full it is its duty to tell the CEO for completion or look back in the history"): a part of the request with no
  data that a member could bring → the Writer ends with `[[incomplete: {"missing", "need"}]]` → the CEO's `completionPrompt`
  (`team/ceo.js`, step `completion`) orders the completing tasks (one round, ≤ 3) → the Writer writes again with `<signoff>` (its
  first draft, the added tasks); `meta.team.signoff`. `runner/README.md` → "The Writer's complete answer". Deployed 2026-12-26
  (`1612ade`: pull, hq build, `joya-hq` + `joya-runner` restarted).
- **One chat** (2026-12-05, owner: "remove all the sections and have only one: chat; whenever we are not on the chat show a floating chat
  icon that moves us to chat; delete all history of the other chats on production"): the main menu is `/chat` (every user, the accountant
  too) + the Tools submenu; `client/pages/Area.js` `AREAS = { chat: { id: 8 } }` (5 suggestions + 6 for the chain admin, `team.*.js`
  `joya.area.chat.*`); the old routes /stock, /people, /performance, /gm, /bank, /accounting, /legal redirect to /chat; the Payments page
  is the board alone (a payment is asked for in the chat); the chat takes an Excel / CSV statement (`ChatArea.js` `CHAT_AREA`). A floating
  round button (`JoyaApp.js` `fab`, fixed, inline-end bottom) on every page but /chat. Server: `ai.js` `AREAS[8] = 'CHAT'`, `CHAT_AREA`;
  `contextAllowed` accepts area 8 only (the calcs are filtered by access anyway; areas 1–7 answer "this chat area was closed"); the
  names 1–7 stay for the team rules' `area` and the eval contexts; `lib/teamRouter.js` `AREA_DEFAULT.CHAT = gm`; the shared prompt knows
  CHAT sets no default source. Production 2026-12-05: the 311 requests of areas 1–7 (Oct 26 – Dec 4) were exported to
  `/root/joya-ai-requests-areas-1-7-2026-12-05.json` on the droplet and deleted; the 7 of area 8 stayed.
- **The super admin** (2026-12-05, owner: "add moti as a super admin — an admin that can instruct the CEO to change the behaviour of the
  HQ"): a root `users.json` admin with `"superAdmin": true` (moti, id 8). `src/auth/session.js` `allegroUser` passes the flag,
  `src/access.js` `accessFor` → `access.superAdmin` (admin only), `/joya/me` `superAdmin`, the users list `superAdmin` (Settings → Users
  badge "סופר-אדמין"). Only the super admin changes how the HQ behaves: `ai.js` `checkRule` / `applyRule` refuse everyone else ("only the
  super admin can change how the HQ works"); the runner's context `user.superAdmin`, the shared prompt plans a `rule` only for them, the
  CEO's system prompt (per access, `+super` in the model key) accepts a behaviour instruction from the super admin as a gm task and tells
  anyone else that only the super admin may change the team's behaviour. Everything else an admin can do is unchanged.
- **The payroll Excel is built the admin's way** (2026-12-05, owner: "when payroll's Excel is requested go through the process of the
  admin — update from Tabit, create the payroll data and export it by this format — with the shift error list"): calc `payroll_files`
  now BUILDS the month by default (`ai.js` `payrollFiles` → `source.payrollBuild` → Local API `POST /payroll/build`, refresh from Tabit
  for the chain admin; month = the one asked, else the month before today's): per location the totals, every employee (exportable or
  the reasons), `shiftIssues` (employee, date, role, entry, exit, missing), `hourCapWarnings`, `exceptions`, `notExportable`,
  `newEmployees`. Then (owner, same day: "the full process always — Tabit update, build while keeping but ignoring the problems,
  export the file — to the Drive only, and provide the link"; the first try planned `saved: true` and gave the 3-employee saved file):
  no `saved` option any more; the two files (`GET /payroll/build.xlsx` tlush / import) are put in the owner's Drive folder as Excel
  files, one per branch × month × kind, replaced in place on the next request (`sheets.js` `upsertDriveFile`, key
  `payroll:<branch>:<month>:<kind>`), and the result's `drive.{tlush,import}.{url,name,replaced}` is what the chat links under the
  answer (`AskBox.js` `PayrollFiles`; the old `/joya/payroll/files` route stays only for old answers). Writer rules in
  `runner/team/parts/manpower.js` (the shift issues table always). The owner's name for the payslip Excel is **גיליון התלושים** (button
  label, suggestion, writer rule; never "קובץ התלושים"). Admin side: `payroll.js` `buildMonthPayroll`,
  `builtPayrollSummary`, `builtPayrollFile`; the page's break rule moved to `shared/payrollBreaks.js` (used by both). Checked against
  the owner's own export of רמת החיל 2026-11 (same sheets, people and lines). Deploy: root build (Shifts.js), `allegro-admin`, hq
  build, `joya-hq` + `joya-runner`.
- **The request map** (2026-12-05, owner: "take the history of all the chats and tasks so far and compress it; map user request types to
  the action needed; as super admin I want to request this list"): `lib/requestMap.js` — `REQUEST_TYPES` (56 types in 10 groups, built from
  the 326 stored questions Oct 26 – Dec 5 and the 188 eval questions, grouped by the calcs that ran: title, example (no personal names),
  member, what the system does, what the user gets, `count` asked so far), `isRequestMapQuestion` ("מפת הבקשות", "מה אתה יודע לעשות",
  "request map"), `requestMapAnswer(lang)` (an intro + one Markdown table per group). `ai.js` `ask` answers it at once for the SUPER ADMIN
  (`meta.requestMap`, left out of the history and the usage card); anyone else asking the same gets the team map. Add a row for every new
  capability. Test `test/test_request_map.mjs`.
  **The CEO follows the map** (same day, owner: "the CEO uses that map when analyzing the request and, if it fits, follows the process; if
  the best is a tool, process the answer and send it back with the link to the tool"): `ceoMapLines(allowedMembers)` puts one line per
  type (id, member, what the system does, `tool`) in the CEO's system prompt (~6.9K input tokens, cached: ~$0.007 a triage); the triage
  JSON gets `type` per task (a map id; `normalizeTriage` drops unknown ids) and a top-level `tool` (a path of `TOOLS` — the app's pages;
  unknown paths dropped). The runner gives the member's planner the type's hint in `<task>` (`task.typeHint`), tells the Writer a tool
  link sits under the answer, and stores `meta.team.tool { path, label }` + `meta.team.types`; the chat shows "🔧 לכלי: …" under the answer
  (`AskBox.js` `ToolLink`). The answer is still computed and written — the tool is added, never a redirect (the שקלפ / bank-lines
  two-links instant answer of 2026-11-28 stays as it was). Live check 2026-12-05: bank recon → bookkeeper / bank-recon / tool
  /accounting/bank-recon; staff changes, missing invoices, yesterday's sales → the right type, no tool. Tests `test_request_map.mjs`,
  `npm run test:runner` (35).
- **The legal timetable — דיונים ומשימות** (2026-12-13, owner: "I see that some discussions are missing … it is crucial to be accurate about
  when and where discussions are going to take place; extend this page to contain tasks and their schedule so we won't miss anything;
  tasks are generated from decisions in the file"). What was wrong: the court's hearing list (`sittings`) existed only for the 7 cases
  downloaded with the first owner's login on 2026-11-16 — the extension never sent it, so 29 of the second owner's 36 open cases had none; the fallback read
  only the last 4 decisions' AI descriptions with a loose regex, and not at all when a (stale) court list existed — 51710-09-26
  (hearing set in the 5th-last decision), 47567-02-26 (14.2.2027 in an older decision), 19663-09-25 and 14556-08-25 (moved by a
  decision after a cancelled court row) were missing from the דיונים tab. Now: (1) the extension (1.5.0, phase `calendar`) reads the
  court's own Sittings lists of EVERY open case in the new interface on every run and sends them as the case's `sittings`
  (`putCase` accepts them without rows; a run with lists and no papers is still `ready` for the agent; `file_in.mjs` replaces the stored
  list, `sittingsAt`); (2) the owner's machine reads the dated events out of every decision / verdict / protocol / summons / clerk
  notice of the open cases (`~/legal/_tools/events.mjs`, haiku; a date not written in the paper's text is DROPPED — 677 kept, 175
  dropped on the first run; `_cache/event`, catalog `documents[].events`; `sync_agent.mjs` runs it after describe); (3) the admin merges
  both per case (`admin/server/modules/legalCalendar.js`, the newer statement wins, disagreements → `checks`; `GET /legal/calendar`,
  `legal_api_readme.md`); (4) Joya: `GET /api/joya/legal/calendar` + `POST /api/joya/legal/tasks/:key` (`services/legal.js` — the task's
  state done / open / dismissed in `joya_settings` "legalTasks", the task itself comes from the archive, key = case | paper | date | words),
  the "לוח זמנים" tab of `/legal/manage` (`pages/Legal.js` `Calendar`: by day, month / 3 months / all, hearings + tasks, overdue first,
  tick box, "⚠ לבדוק"), the case page's timetable, calc `legal_tasks` (+ `legal_hearings` rebuilt on the same data; PLAN / WRITE rules in
  `team/parts/legal.js`, request map `legal-tasks`, eval `l-tasks`). The sync plan also counts a lead case's papers for its joined
  numbers (`alsoNumbers`) — the 14 papers that were fetched and skipped on every run. Tests `scripts/test_legal_calendar.js`,
  `test_legal_archive.js`, `hq/test/test_legal_sync.mjs`, `test_team_router.mjs`. First real run of the extension still to confirm the
  Sittings rows' field names (`calendarSample` in the run summary). The owner reloads the extension.
- **The legal writer** (2026-12-05, owner: "an entity legal writer — a lawyer whose role is to prepare legal documents (Word / PDF),
  responses to a legal situation that can go to lawyers / court; the best model available; e.g. a legal answer in the current case to
  stop the procedures; I want to switch to work directly with the writer to discuss and optimize the document"): member `drafter`
  (`lib/teamMap.js` MEMBERS, badge עו"ד מנסח/ת, team legal, access admin, `drafts: true`, no assessment step). Routing: `lib/teamRouter.js`
  `isDraftRequest` = a writing verb (תנסח / תכין / תכתוב / טיוטה / draft / write / prepare) + a document for the court or the other side
  (תגובה, בקשה לעיכוב הליכים, כתב הגנה, ערעור, תצהיר, מכתב התראה, …; not a question "מה כתוב ב…"), checked before the lawyer's words; an
  address "מנסח, …" / "@drafter"; `ROLE_IDS` + `TEAM_OF`. The CEO (`team/ceo.js` JOBS.drafter) gives every "write a document" request to
  the writer, the lawyer only when the user also asks whether / what the risks are. Request map row `legal-draft`. The task
  (`runner.js` `runTask`, `drafting` = member drafter + `team.drafter`): the member's planner (`team/roster.js` parts drafting + legal —
  `team/parts/drafting.js`: fetch legal_case with papers all + legal_document of the paper the document answers; a dialogue turn plans
  calcs only for facts not in the document) → compute → the DRAFT STEP `team/drafter.js` (`drafterSystemPrompt`: Israeli procedure, the
  court's form, law + section, never invent — "(לבדיקה)" / "[להשלים: …]", facts only from <results> / <document> / the user; `draftPrompt`;
  `normalizeDraft` appends `DRAFT_NOTICE` once; JSON { title, document (Markdown) | null, reply, missing }) on `team.drafter()` =
  `index.js` TriageModel `JOYA_DRAFT_MODEL` (opus, thinking on, `DRAFT_TIMEOUT_MS` 240 s — the one task allowed past the minute) → the
  runner posts `POST /joya/ai/runner/:id/document` → `ai.js` `saveDocument` → `services/docs.js` `upsertDriveDoc` (`lib/docHtml.js`
  `documentHtml`: Markdown → RTL HTML, `<ol start>` keeps the paragraph numbers through the sections; Drive converts it to a GOOGLE DOC
  in `JOYA_SHEETS_FOLDER`, appProperties `joyaDoc` = the first request's id; a later turn updates the SAME Doc by id) → `meta.document`
  { id, url, name, title, version, updatedAt, member } on the request (answer() keeps it). A single writer task answers with the writer's
  own `reply` (no Writer, no number check); next to other members the Writer gets `document { title, made, reply, missing }` in <tasks>
  (`parts/drafting.js` write). Meta: `team.mode` `draft`, `team.draft { changed, missing, error? }`, step `draft`.
  **Working directly with the writer**: `AskBox.js` `LegalDocument` (📝 Google Docs, Word, PDF = `GET /joya/ai/requests/:id/document.docx|pdf`
  → `ai.js` `documentFile` → `docs.js` `exportDriveDoc`; the button "לעבוד עם המנסח/ת על המסמך" → `ChatArea.js` `docMode` { requestId, docId,
  title } in sessionStorage per chat, a bar above the field with "סיום"). While it is on, `POST /ai/ask` carries `document: { requestId }` →
  `ai.js` `ask` → `directOf` → `meta.direct { member: 'drafter', documentOf, document { id, title, version, url } }` (admin only; no page
  choice / team map for it) → `buildContext` `directContext` puts the Doc's CURRENT plain text (`readDriveDocText`, hand edits included)
  in `request.direct.document.text` → the runner skips the CEO (`triage.by` `direct`, one task `direct: true`; the planner's <task> block
  gets the document's start) and the draft step gets `<document>` + the chat's earlier turns on the same Doc (`chatHistory` items carry
  `documentId`; `documentTurns`); `document: null` = a reply only, `meta.document.unchanged`. Badge "עבודה ישירה על המסמך"; the team map
  text and the drawing (purple box "ניסוח מסמך משפטי") show the step; chat suggestion s12 (admin). Live checks 2026-12-05: a test Doc
  created / replaced in place / read back / exported docx + pdf in the owner's folder (then deleted); one Opus draft on sample facts (see
  `runner/README.md`). Tests `test/test_doc_html.mjs`, `test_team_router.mjs`, `npm run test:runner` (38). Needs an hq build +
  `joya-hq` + `joya-runner` restart; no admin change.
- Planner eval: see the books (2026-11-07) for the latest run. Unit 34, runner 12, smoke 63 + 1 known failure ("the raised quantity
  moves the next recommendation" — a weighted median of 8 lists cannot move on one raised list; test/design
  mismatch, not a bug).

Open, in order:
1. **Production tables**: `hq/sql/add-joya.sql` (the simplified 10 tables) on the `allegro` DB. Ask the owner
   first; only `CREATE TABLE IF NOT EXISTS` / `INSERT IGNORE`. Then log in at
   https://hq.allegrogruppo.com with an admin e-mail and check `/api/joya/me`.
2. **Manpower forecast on real data** (by-shift wired; Tabit clock data Jul–Oct 2026 loaded; diners = EMA span 4
   over 8 weeks). Check the answers with the owner — some shifts are still 2–5 above the usual headcount.
3. Next manpower tasks with the owner (the chat is the main interface; prefer prompt fixes in
   `runner/hq-analyst.js` over new pages; run `npm run eval` after each prompt change).
4. The admin login security problems (root `CLAUDE.md`) before managers get the link.

Local development: the PRODUCTION DB from the root `.env` (like the admin), the Allegro admin on :3021
(`npm run adminDev` at the root), Joya HQ
`npm start` / `npm run dev`, AI runner `npm run runner`. The runner must run or chat questions fail after 6 minutes.
Stop a process by its PID: `pkill -f "node server.js"` also matches your own shell.
