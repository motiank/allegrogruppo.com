# Joya HQ AI runner

Answers the questions and change requests written in the Joya HQ app (`hq/`, see `../README.md`). It talks to
Joya HQ over HTTP only. `npm run runner` in `hq/`. No dependencies, no API key: model calls go through `claude -p`
on the subscription login (`model.js`: no tools, safe mode, empty working dir). Env: `../env.joya-hq.example`
(it loads the same env files as the server, `../lib/env.js`).

Flow for one request (`runner.js`; **the CEO flow**, owner 2026-12-05 — "the CEO accepts the user prompt, is familiar with the
chat history, his goal is to address the user request; he can ask for clarification; assembles the relevant team members, a task per
member, sends them to work, waits no more than a minute, collects and merges, removes redundant answers, can decide on another
round, and sends the complete data to the Writer"):
1. `GET /api/joya/ai/runner/pending` → ids; `POST …/:id/claim`.
2. `GET …/:id/context` → the question, today, the user's locations/roles/shifts, the list of calculations, the chat history, the
   object in view (order list, staffing plan, inquiry) and the change formats.
3. **The CEO's triage** (model, `team/ceo.js` `ceoSystemPrompt(access)` — the members THIS user may ask; `JOYA_CEO_MODEL`,
   fable — the latest Fable, owner 2026-12-26; was sonnet): the request against the history and the picker scope, the word rules' route (`lib/teamRouter.js`) as a hint → JSON
   `{ clarify, tasks: [{ member, task, mode, depth, speciality, adviser }], note }`. A clarification is posted as the answer at once
   (`meta.team.mode` `clarify`, role `ceo`); the user's reply is the next question, and the CEO never clarifies twice in a row.
   A failed or unusable triage → one task from the word rules (the old route), so an answer always comes.
4. **The tasks** (`runTask`), all of a round in parallel, each under `TASK_TIMEOUT_MS` (60 s): the member's **plan** (its prompt,
   `team/roster.js` `promptsFor`; `request.question` = the task, the user's words in `<task>`; the member's live planner
   session of this chat when there is one) → `POST …/:id/compute` (the computes of one answer go one after the other; from the
   second on with `merge: true`, so joya-hq keeps every task's results on the request and one proposal) → the expert's **assessment**
   (`team/advisor.js`) when the task's mode asks for one (the CPA's on the analyst's data when `adviser` says so). A task that fails
   or runs out of time is returned as failed; the others go on.
5. **The CEO's merge** (the same model) when more than one task ran or one failed: `{ drop, next, note }` — duplicates dropped, at
   most one more round (`MAX_ROUNDS` 2) of new tasks, a note for the Writer. One good task → no merge call.
6. **The Writer** (model, `team/writer.js` `writerPromptFor(members)`: the shared rules + the writer's rules + the WRITE formats of
   the members whose data it writes, one prompt per set) → one answer from the request, the tasks (`<tasks>`: member, task, opinion,
   failure), the results tagged by task, the proposal / file, the CEO's notes. A single pure explanation (mode `advice`) is the
   expert's own text, no writer. The runner adds a missing assessment title or closing line itself.
7. `verify.js` lists numbers in the answer that are not in any task's results (rounding, thousands, %, dates allowed).
8. `POST …/:id/answer` with `meta.team` (`role` = the member, or `ceo` when several; `members`, `mode`, `rounds`, `badge`
   "מנכ"ל עם …", `adviser`, `failedTasks`, `afterClarify`), `meta.models` (steps `ceo`, `plan` per member, `advice`, `merge`,
   `write`, with model, tokens and cost), `meta.unverifiedNumbers`, `meta.instructionsVersion` (the member's prompt pair) and
   `meta.writerVersion`. A proposal waits for the user's Apply in the app. Nothing at all computed → the request fails cleanly.

Measured 2026-12-05 (the CEO's triage alone, sonnet, thinking off): 4–8 s and $0.005–0.018 per request (~2.8K tokens in); a
clarification for "תשלם לו 5,000", a follow-up "ובאוקטובר?" resolved from the history, a tax judgement on an analysis routed as
analyst + adviser cpa, a house-arrest question as lawyer / criminal / assess.

**Live chat sessions** (`session.js`, 2026-11-08; since the CEO flow one process — the member's planner — per chat AND member, the
Writer is a one-time call): the questions of one chat (same user and chat area; the general
chat also the same restaurant) go to the same `claude` process, which stays alive between questions (stream-json
on stdin/stdout), so the model keeps the conversation. Later questions send only what changed in the context, and the
planner also gets the previous answer. A session closes after 30 minutes with no question, past 150K tokens, when a
question of the chat was deleted or asked again, or when a request fails; at most 6 live sessions (the oldest idle
one closes first; when all are busy the question uses one-time calls). A new session starts from the hub's
`<history>`. Env: `JOYA_LIVE_SESSIONS` (6, 0 = off), `JOYA_SESSION_IDLE_MIN` (30), `JOYA_SESSION_MAX_TOKENS` (150000).

At most `context.limits.maxCalcs` calculations run per request (`MAX_CALCS` in joya-hq `services/ai.js`, 6).
Extra ones come back as errors, so the answer can say what was left out.

Env (`env.joya.example`): `JOYA_HQ_URL` (default `http://localhost:4300/api`), `JOYA_API_KEY` (sent as
`X-Joya-Key`, same value as in joya-hq's env; with none joya-hq accepts loopback only), `JOYA_MODEL` (sonnet),
`JOYA_POLL_MS`, `JOYA_CONCURRENCY`. A request not answered in 6 minutes fails on joya-hq.

Measured 2026-10-12 on the demo data (sonnet, thinking off): 8–16 s per request, 4 of 4 answered with no
unverified numbers.

Measured again 2026-10-14 against the separate joya-hq service: 2 of 2 answered in about 9 s, no unverified numbers.

Test: `npm run test:runner` (fake model, fake Joya HQ).

Eval (real model, costs subscription usage): `npm run eval` (`scripts/eval.mjs`, `--only=`, `--model=`).
It runs the 37 labelled questions of `eval/fixtures.json` through the planner, against the fixed contexts in
`eval/contexts.json`, and grades the plan: calculations, dates, locations, params, changes, what-if, draft,
and one injected customer text. Nothing is sent to joya-hq; the writer is not graded. Report:
`state/eval-*.json`. Re-capture the contexts on a local DB after a demo re-seed or a context change:
`node scripts/joya-eval-context.mjs` in `hq/` (note: the AREA context was added by hand on 2026-10-23). Run the eval after every prompt change.

Measured 2026-10-21 (sonnet): `joya-hq-1+2fd33e7b` 31/32 (it ran `sales_summary` again on the month before,
although `sales_summary` already compares with it); after one prompt line on that, `joya-hq-1+8cbeb756` 32/32, median 5.2 s per plan. 2026-10-23: `joya-hq-1+9638d0b5` 37/37 (5 manpower questions added).
On the server it runs as a service next to Joya HQ (`node runner/index.js`, working directory `hq/`), started
after it, as a user with a logged-in `claude` CLI.

## Progress and the stop button (2026-12-26)

Owner: "instead of 'no answer' after 150 seconds, the client should be able to ask for the status; after checking that nothing is
really stuck, the answer explains in a few words what has been done so far and what is left; the user can halt the process at any
state, with the halt button part of the progress notification."

- **Progress reports.** `handle()` posts `POST /joya/ai/runner/:id/progress` at every stage (`ceo`, `tasks`, `merge`, `write`,
  `completion`, `file`) with `done` (short lines: "the CEO gave 2 tasks", "payroll: 1 calc done"…), `left` and a `note`, in the
  user's language (`progressWords`). A heartbeat repeats the last report every 10 s while a model works. The hub keeps it in
  `meta_json.progress`, refreshes `claimed_at` (so a live request never goes stale — `failStale` looks at the last report, not at
  the start) and answers with the user's stop request. The chat polls the request every 3 s and shows "בוצע / נותר" with the seconds
  under the typing dots, and the **עצור** button.
- **The stop.** The button calls `POST /joya/ai/requests/:id/halt` (the asking user only) → `meta_json.halt`. The runner sees it on
  the next report (within 10 s), aborts an `AbortController`: a running model process is killed (`TriageModel.call` / `LiveModel.call`
  take `{ signal }`, error code `HALTED`), the next stage check throws, and the catch posts a **short answer** — "הופסק לבקשתך אחרי N
  שניות. בוצע: … לא בוצע: …" — as ANSWERED with `meta.halted`, never a failure. The calcs already computed stay on the request.
- **The stop reaches everything.** A running model call (the Writer, a planner, an assessment, the legal draft) is killed through
  the signal; a computation in the hub cannot be killed, but the run moves on at once (`abortable`) and the computation's late
  result is only stored. The hub writes the progress, the stop, a file and a document as JSON merge patches (`patchMeta`,
  `JSON_MERGE_PATCH`) — the first version rewrote the whole meta at the end of a long computation and erased the stop pressed
  during it, so the button did nothing (owner, 2026-12-26).
- **Soft and hard limits.** `TriageModel` has `timeoutMs` (soft) and `hardTimeoutMs`: at the soft limit the call goes on and
  `onSlow` is told (the runner reports "the Writer is still writing (N s)"); at the hard limit it fails with code `TIMEOUT`, and the
  runner answers the same short way ("הכותב/ת לא סיים/ה את התשובה בזמן"), with `meta.timedOut`. The Writer: 150 s soft, 7 minutes
  hard; the advisors: 180 s / 6 minutes; the CEO and the planners keep their single limit (they have fallbacks). Tests in
  `runner/test/runner.test.js` (`progress:`, `stop:`, `model:` — node plays the CLI).

## The chat-experience review (2026-12-31)

The owner asked for the 5 most important improvements after a review of 416 chat requests (the escalating 8-turn Beecomm table loop
of 2026-12-26, the lost Excel on a follow-up, 32 assumed answers vs ~1 clarification, 8 answers admitting a cut list, raw English
errors shown to a bookkeeper, no feedback anywhere). Built the same day:

1. **The memory of results.** The hub's history items carry `results` = the STORED computed results of the newest 3 earlier answers
   (`ai.js` `HISTORY_RESULTS`, lists cut to 40 rows, ≤ 14K chars an answer, `compactResults`), plus the user's `feedback` (👎 + reason)
   and the CEO's `assumed`. The Writer gets them as `<history_results>` (data, as good as `<results>`: "add a column", "merge",
   "without December" reuse them — `WRITER_RULES` "THE MEMORY OF RESULTS"); `verify.js` counts them as known numbers. The CEO sees
   which results the memory has (not the data) and may set `"reuse": true` with fewer tasks — or none: then the Writer answers from the
   memory alone (badge "מנכ"ל (מזיכרון הצ׳אט)", `meta.team.reuse` = the history items used). **The pinned file**: after a question with
   a file the chat pins it; every next question sends `attachmentFrom: <request id>` and the hub copies the stored text (`ask`). The chat
   draws a dashed line above the oldest question the AI still remembers (`lib/chatMemory.js`, `GET /joya/ai/status` → `memory`).
2. **Ask instead of assume.** The CEO's clarification carries `options` (2–5 tappable answers → `meta.team.options`, chips in the chat:
   a tap sends the option as the reply); every default it took goes in `assumed` [{ what: period | scope | company | variant | source |
   other, value, alternatives }] → `meta.team.assumed` → chips under the answer ("הנחתי: תקופה: …"), a tap on an alternative asks the
   question again with it. The CEO's rule 2 says WHEN to ask (a report / file / table with no period, a year-crossing default, a report
   variant — VAT income / input / full, short / detailed — a closed branch in the months). `team/glossary.js` = the owner's words
   (שקלפ, גיליון התלושים, חבר vs מולטיפס, "דוח מע"מ" = the full statement, הוזנו = the entry date, לטיפול ≠ רעש…), read by the CEO and
   the Writer.
3. **Never a cut list.** `cutLists(results)` finds a result list the Writer saw cut (> 60 rows); when no file exists and the user wanted
   rows (`wantsRows`: list words in the question, or a table in the answer) the runner asks the hub for the complete file itself
   (`/file` with `auto: true`) and appends "הרשימה המלאה (N שורות) בקובץ שמתחת לתשובה" (`meta.team.autoFile`). The Writer's rules
   forbid "ask again for the rest / month by month"; the CEO's task for a list says every row is needed.
4. **Failures and waiting.** The chat maps a failed request's raw error to one kind (`lib/chatErrors.js`: login / runner / timeout /
   model / access / other) and shows a Hebrew line with a "שלחו שוב" button (the raw text behind "details"). The runner posts its
   health (`POST /joya/ai/runner/health`: a ping every 30 s; `{ ok: false, reason }` on a model error that says the claude login died;
   `{ ok: true }` on the next good answer) → `joya_settings` 'runnerHealth' → `GET /joya/ai/status` → a banner in the chat (down /
   login / error, the reason for the admin). The progress block shows a ticking timer from the first second ("המטה עובד על
   התשובה…"); the "usually under a minute" promise is gone. ↻ and "send again" make a NEW question (`retryRequest` inserts a row with
   the same question, scope and attachment; `meta.retryOf`) — the old answer and its Sheet link stay. × removes the question from the
   screen with a 6-second "ביטול" before the server deletes it.
5. **Feedback and transparency.** 👍 / 👎 under every answer (`POST /joya/ai/requests/:id/feedback` { vote, reason } → `meta.feedback`;
   the System page card "משוב על תשובות" lists them, `GET /joya/ai/feedback`; the chat history gives the 👎 to the CEO and the Writer as
   a complaint). A sources footer under every answer (`lib/answerSources.js`: the calcs' groups → "Beecomm (קופה) · 1.11.2026–30.11.2026
   | חשבשבת (הספרים) · …"). The Writer's prompt carries `<capabilities>` (the request map's types) and the rule "before 'there is no
   way', check it and ask the CEO for that type with [[incomplete]]"; the CEO's rule 5 says the same for its tasks.

**The fast path for the recurring reports** (owner 2027-01-01: "implement the fast path for the recurring reports too"; `lib/fastPath.js`):
a question that names a known report type by its words alone — `FAST_TYPES`: the bank reconciliation report, the three VAT reports, the
payslip / Micpal files, who left and who is new, the daily dashboard, the weekly performance report, the card-income forecast, payments
by method, invoices not booked / entered twice, the bookkeeper's cheque work list, the employee list, the branches' revenue, P&L, aging —
skips the CEO's triage: the type's member gets the question as its task at once (with the type's hint and tool), and the answer is
written on the fast Writer model (`JOYA_FAST_WRITER_MODEL`, default `JOYA_MODEL` = sonnet; the prompt is the same). Not taken when the
question depends on the chat: a reply to the CEO's clarification (the last history role is `ceo`), a follow-up or complaint word (שוב,
גם, בלי, תוסיף, חסר, לא ענית, "ו…" at the start…), a file attached, the legal writer's dialogue, or no period where the type needs one
(`period: 'said'` — then the CEO asks or assumes as usual); a type with a fixed default (`'fixed'`: the payslips = last month, the
dashboard = today…) shows the default as an assumption chip. `meta.team.by` `fast`, `meta.team.fast`, badge line "מסלול מהיר (דוח
מוכר)"; the progress says "דוח מוכר: ישר לחבר הצוות". `JOYA_FAST_PATH=0` turns it off. The Writer's sign-off still works (the CEO runs
the completion round). Tests: `test/test_chat_ux.mjs` (fastPath), `runner.test.js` (the fast path skips the CEO and uses the fast Writer;
a clarification reply and the switch go through the CEO).

**Replies — threads in one box** (owner 2027-01-01: "reply to an answer just like in WhatsApp — several rounds within one box; a clear
distinction between the user's request and the team's reply"): ↩ on a team answer puts the chat in reply mode (a bar above the field);
the question is sent with `replyTo` → `ai.js` `ask` stores `meta.replyTo { id, question }` and `meta.threadRoot` (the first question
of the thread; a reply to a reply keeps the same root). The chat groups the requests by `threadRoot` into one box (`lib/chatMemory.js`
`groupThreads`, ordered by the newest round), every round = the user's bubble (tinted, pushed to the end side, with ↻ ✎ ×) and the
team's bubble (the answer, the badge, ↩). For the AI: `chatHistory` puts the replied-to answer in the history whatever its age, marked
`repliedTo`, with its stored results; `request.replyTo` reaches the CEO and the Writer (rule: the request CONTINUES that answer — its
subject, period, places, shape and results); the planners' last-3 history keeps it; a reply never takes the fast path.

Tests: `npm run test:runner` (61: the memory, reuse with no task, the options, the assumptions, the automatic file), `npm test`
(`test/test_chat_ux.mjs`: the error kinds, the memory window, the sources footer).

## The AI team (2026-12-03)

The one analyst became a team (owner: "a GM, an accounting team — CPA, accountant, payroll accountant — and a legal team").
The team is invisible: the question's WORDS choose the member, not the menu area (people ask bank questions from the stock chat).

| Member (`role`) | Badge | Prompt parts (`team/parts`) | Calc groups (`lib/calcGroups.js`) | Who may ask | Opinion step |
|---|---|---|---|---|---|
| `gm` | מנכ"ל | all | all the user may run (= the analyst of before) | everyone (the GM chat: chain admin) | no |
| `bookkeeper` | מנהל/ת חשבונות | bank, finance, payments | finance, bank, cards, payments | admin, accountant | no |
| `cpa` | רו"ח | bank, finance + `knowledge/cpa.md` | finance, bank, cards | chain admin | yes |
| `payroll` | חשב/ת שכר | manpower, performance + `knowledge/payroll.md` | manpower, performance | payroll access | yes |
| `lawyer` (criminal / business / tax) | עו"ד | legal + `knowledge/lawyer-<speciality>.md` | legal | chain admin | yes |

Flow of one question (`runner.js` `decideRoute` → `answerOne`):
1. **Route** — `lib/teamRouter.js` (pure rules: an address "רו"ח, …" / "עו"ד …" / "@gm" wins; then the domain words — legal, then
   the books / bank / cheques / payments, then manpower, then performance / stock; a professional question ("האם מגיע", "מה הסיכון",
   "מה זה …") sets `mode` `advice` (an explanation, no data) or `both` (data first, then the opinion) and `depth` `explain` / `assess`;
   no domain word → the member of the chat's last answer, else the area's default; nothing → `team/router.js` on Haiku; on failure
   the GM). A member the user may not ask → the GM (`meta.team.wanted`). Replay of the stored questions: `node
   runner/scripts/route-replay.mjs` (read only) — 2026-12-03: 304 questions, 100% by the rules, 99% agree with the calcs that ran.
2. **Plan → compute → write** on `JOYA_MODEL` (Sonnet) with the MEMBER's prompts (`team/roster.js` `promptsFor`: `team/shared.js` +
   its parts) and only its calcs (`calcsFor`). Live sessions are per chat AND member (the key carries the role). `mode` `advice` skips
   this step (compute still records the empty plan).
3. **Opinion** (`team/advisor.js`, modes `advice` / `both`): one call on `JOYA_ADVICE_MODEL` (Opus, thinking on) for `assess`, on
   `JOYA_EXPLAIN_MODEL` (Sonnet) for `explain`; system prompt = the advice rules + the member's knowledge file (a DRAFT, "טרם נבדק" —
   the owner's CPA and lawyer check it; a fact outside it is marked "לפי ידיעה כללית — לבדוק"); the text goes under the member's title
   and the runner adds the member's fixed closing line (not a substitute for the human professional). `verify.js` checks every number
   of the whole answer. `JOYA_ADVICE_PER_USER_PER_DAY` (40): past it the opinion runs on the explain model (`meta.team.capped`).
4. **Meta**: `team` { role, mode, depth, speciality, by, badge, wanted?, capped? } and `models` [{ step route|plan|write|advice, model,
   costUsd, inputTokens, outputTokens, ms }]; `instructionsVersion` = the member's own prompt hash. The chat shows the badge
   (`client/AskBox.js` `TeamBadge`), the System page the team card (`GET /api/joya/ai/team/usage`).

`hq-analyst.js` still exports `PLAN_PROMPT` / `WRITE_PROMPT` / `INSTRUCTIONS_VERSION` = the GM's build (every part, the old analyst):
the eval, the runner test and the smoke test keep working. Edit the prompt text in `team/shared.js` and `team/parts/*.js`, never in
`hq-analyst.js`. The eval routes every fixture first and plans with the member's prompt (`--role=gm` forces the full one; a fixture may
expect `route: { role, mode, speciality }`). Tests: `npm run test:runner` (the team cases with a fake team), `node --test
test/test_team_router.mjs` (the rules, the roster, the advisor).

**The team describes itself** (2026-12-04, owner). A question about the team itself ("מי בצוות ה-AI ואיך הוא עובד", "map the team",
"who are you") never reaches the runner: the server answers it from `hq/lib/teamMap.js` (the same `MEMBERS` this roster spreads
into `ROLES`, so the map, the badge and the access rules cannot drift apart) and the chat draws the team (`client/TeamMap.js`).
Every member's prompt opens with its role ("You are the team's CPA…"), and `team/shared.js` tells a member to say who it is when
asked and to point to the map question — so a follow-up inside a live session stays transparent too.

**The analytics team** (2026-12-04, owner): the member `analyst` — parts analytics (its own: the sources, the KPI formulas, the
answer format) + performance + bank + manpower (≈ 16K tokens of prompt against the GM's ≈ 30K); calc groups performance, stock,
manpower, cards, bank plus seven books' analysis calcs by name (`lib/teamMap.js` `MEMBERS.analyst.calcs`, added by `calcsFor`);
knowledge `analyst.md`. The router sends sales / performance / stock / purchasing and the analysis words to it (the GM keeps the
GM area and the rest). `route.adviser = 'cpa'` on an analysis question that asks for a judgement about the books or tax: the
analyst's plan and write, the CPA's assessment (`answerOne` → `team.advisor(depth, route.adviser || route.role)`), the badge
"בהתייעצות עם רו"ח"; the adviser is dropped when the user may not ask the CPA. Eval the analyst alone: `node runner/scripts/eval.mjs
--only=g-` (also `p-`, `s-`, `h-`), the route column shows the member.

**The Writer's complete answer** (2026-12-26, owner: "the writer should have an extended Excel skill, be exposed to the chat history and
compose a professional answer that addresses the request — the answers are sometimes partial and the user gets into an endless loop"):
the hub's history is now the last 8 answered questions of 12 hours with the answers cut at 4,000 characters (`HISTORY_*` in `ai.js`);
the planners still read the last 3 (`historyBlock(ctx, { last: 3 })`, no answers), the Writer all of them with the answers and who
answered. `WRITER_RULES`: every part of the request answered (a missing part gets one line: what, why, how to get it); a repeated /
sharpened question is answered with what the earlier answer lacked, never the same answer again; a list is complete up to 150 rows;
beyond that, or when the user asked for a file / Excel / to share, the Writer ends with `[[file: {"title", "columns"}]]` and the
runner (`extractFileRequest`) asks the hub `POST /joya/ai/runner/:id/file` (`ai.js` `fileForAnswer`: the request's calcs again in
export mode → `createSheet` → `meta_json.file`); the chat shows the link as for a planned file; a failure adds one line to the
answer; a file the plan made wins. The cut-rows note in `<results>` says "NOT shown anywhere yet" when no file exists (it used to
say "in the file" even with no file).
**The Writer signs the answer off** (same day, owner: "if the answer is not correct or full it is its duty to tell the CEO for
completion or look back in the history"): when a part of the request has no data in the results but a member could bring it, the
Writer ends its answer with `[[incomplete: {"missing", "need"}]]`; the runner (`extractSignoff`) calls the CEO with
`completionPrompt` (ceo.js; step `completion`; same JSON as the merge), runs the tasks it orders (one completion round, at most 3
tasks, `round` + 1) and calls the Writer again with `<signoff>` (what was missing, the added tasks, its first draft) — the second
answer is final, any marker in it is ignored. No task from the CEO → the first answer stands (the Writer states the gap in it);
no CEO → the marker is only removed. `meta.team.signoff { missing, need, completed, tasks }`. Tests `npm run test:runner` (47).

**The CEO flow in short** (2026-12-05): triage → tasks (parallel, ≤ 1 min each) → merge (+ one more round at most) → Writer. Cost per
simple question ≈ the old flow + the CEO's triage (~$0.01); a multi-member question pays each member's plan and one merge. Env:
`JOYA_CEO_MODEL` (fable since 2026-12-26, sonnet before) and `JOYA_WRITER_MODEL` (fable since 2026-12-26, before it the Writer ran on
`JOYA_MODEL`); the CLI alias `fable` is the newest Fable model, so a new Fable release is taken up without a change. The Haiku router (`team/router.js`) is no longer started by `index.js` (the CEO decides; the word rules
are its hint and fallback) — the file stays for the tests. Tests: `npm run test:runner` ("the CEO flow": clarification, the no-twice
rule, two tasks + merge + Writer, a dropped task and a second round, every task failed, the CEO failed).

**The legal writer** (2026-12-05, owner): the member `drafter` (עו"ד מנסח/ת) WRITES legal documents — a response to the court, a motion
(stay of proceedings, postponement…), a statement of defence, a warning letter. Its task = the member's planner (parts drafting +
legal: fetch the case with every paper and the paper the document answers) → compute → the draft step `team/drafter.js` on
`JOYA_DRAFT_MODEL` (opus, thinking on, up to `DRAFT_TIMEOUT_MS` = 4 minutes — the one task allowed past the CEO's minute): JSON { title,
document (Markdown), reply, missing } → the runner posts the document to the hub (`POST /joya/ai/runner/:id/document` → a Google Doc in
the owner's Drive folder, `meta.document`) and answers with the writer's `reply` alone (no Writer). Working DIRECTLY with the writer:
when the context carries `request.direct` (the user pressed "לעבוד עם המנסח/ת" in the chat) the runner skips the CEO, the planner gets
the document's start, the draft step gets the Doc's current text (`<document>`) and the chat's earlier turns on it (`<history>`), and
returns the revised document (saved in place) or `document: null` = an answer only. Tests: `npm run test:runner` ("the legal writer":
the task, the direct mode, next to the lawyer), `node --test test/test_doc_html.mjs`.

**The CEO and the request map** (2026-12-05, owner): the CEO's system prompt lists the request types of `hq/lib/requestMap.js` the
user may ask for (`ceoMapLines`); each task may carry the type it follows (`type`, the planner gets the type's description as a hint)
and the triage may name a `tool` (one of the app's pages) — the answer is computed and written as usual and the app shows the tool's
link under it (`meta.team.tool`). Keep the map current: a new capability = a new row there, and the CEO knows it on the next restart.
