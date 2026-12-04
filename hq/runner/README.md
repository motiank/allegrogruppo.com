# Joya HQ AI runner

Answers the questions and change requests written in the Joya HQ app (`hq/`, see `../README.md`). It talks to
Joya HQ over HTTP only. `npm run runner` in `hq/`. No dependencies, no API key: model calls go through `claude -p`
on the subscription login (`model.js`: no tools, safe mode, empty working dir). Env: `../env.joya-hq.example`
(it loads the same env files as the server, `../lib/env.js`).

Flow for one request (`runner.js`):
1. `GET /api/joya/ai/runner/pending` → ids; `POST …/:id/claim`.
2. `GET …/:id/context` → the question, today, the user's locations/roles/shifts, the list of calculations, the
   object in view (order list, staffing plan, inquiry) and the change formats.
3. **Plan** (model, `hq-analyst.js` `PLAN_PROMPT`) → JSON `{ calcs, ops, whatIf, draft }`.
4. `POST …/:id/compute` → **joya-hq** runs the calculations with the asking user's access and validates the
   changes (same checks as the app). The model never computes a number.
5. **Write** (model, `WRITE_PROMPT`) the answer from the results, in the user's language, with period and source.
6. `verify.js` lists numbers in the answer that are not in the results (rounding, thousands, %, dates allowed).
7. `POST …/:id/answer` with `meta.unverifiedNumbers` and `meta.instructionsVersion` (a hash of both prompts,
   so every answer can be traced to the prompt that wrote it). A proposal waits for the user's Apply in the app.

**Live chat sessions** (`session.js`, 2026-11-08): the questions of one chat (same user and chat area; the general
chat also the same restaurant) go to the same two `claude` processes, which stay alive between questions (stream-json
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
