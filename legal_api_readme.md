# Legal API — `GET /local-api/v1/legal/*`

The court cases of the owners (papers downloaded from נט המשפט), served by the admin from the **legal archive in Google
Drive**. Read only, loopback only (same rule as the Local Data API — never add a reverse-proxy route). Built 2026-11-18
for Joya HQ's Legal area: browse every case and paper, download any paper, and give the AI the facts for questions such
as "what was the story with <a claimant>", "what was the verdict", "what is the last decision", "when is the next hearing".

Code: `admin/server/modules/legalArchive.js` (Drive reading + the pure rules), `admin/server/modules/legalApi.js` (the
routes), mounted in `admin/server/server.js` before the Local Data API. Tests: `node --test scripts/test_legal_archive.js`
(no Drive, no DB).

## Where the data comes from

The owner's machine keeps the archive in `~/legal/` (tools in `~/legal/_tools`, Node.js). Since 2026-11-28 it is **one
store by case number** with an index per person (owner: a case both owners are a party of was stored twice):

| Step | Tool | Result |
|---|---|---|
| Download the papers from the court site | the Joya extension + `file_in.mjs` (the old download tools' notes stay in `people/<person>/_tools`) | `cases/<YY-MM number name>/`, one folder per case, every paper once; `index.json` (`people` per case) |
| Text of every paper (OCR for scans) | `text.mjs` | `cases/<case>/.text/<documentID>.txt` |
| AI description of the key papers | `describe.mjs` | cache in `~/legal/_cache/doc` |
| The dated events of the open cases' decisions, protocols, summons (2026-12-13) | `events.mjs` | cache in `~/legal/_cache/event` — every hearing / deadline / follow-up date a paper states, each CHECKED against the paper's own text (a date not written in the paper is dropped) |
| AI story of every case | `history.mjs` | cache in `~/legal/_cache/case/<caseID>.json` |
| Build the catalog | `catalog.mjs` | **`catalog.json`** (everything, `people` per case), `cases/<case>/case.json`, `people/<person>/cases.json` |
| Copy to Drive | `drive_upload.mjs` | the Drive folder "legal" (only new / changed files; `--migrate` once moved the old layout) |

The admin reads **`catalog.json`** from the root of the Drive folder with the invoice agent's Google login
(`INVOICE_DRIVE_CREDENTIALS`, `INVOICE_DRIVE_TOKEN`; that login uploaded the files, so its `drive.file` scope sees them).
`peopleInfo.<person>` holds a salted SHA-256 of the person's ID number (`idSalt`, `idHash`; the number itself stays in
`~/legal/people/<person>/person.json` on the owner's machine): `GET /sync/plan` passes it on, the extension hashes the number the
court page shows after the login and so knows whose archive the run is; the plan's `probes` are the second check.
Root folder: `LEGAL_ARCHIVE_FOLDER` (default: the owner's "legal" folder). Inside the admin the one catalog is split into
one catalog per person (a case goes to each of its `people`), so every endpoint's `person` filter works as before; the old
layout (`<person>/catalog.json`) is still read when the root has no `catalog.json`. The catalogs stay 5 minutes in memory.
Nothing is stored in a database and nothing is written to Drive. After new downloads: run `catalog.mjs`, then
`drive_upload.mjs` — the API shows the change within 5 minutes.

The stories, summaries, outcomes and descriptions were **written by AI from the papers**. The papers decide.

## Envelope

`{ "data": …, "meta": { "people": ["moti","itzik"], "builtAt": "…", "readAt": "…", … } }` or
`{ "error": { "code", "message" } }` — `400 bad_request`, `404 not_found`, `503 legal_archive_unavailable` (Drive not
configured / not reachable / no catalog).

## Endpoints

| Endpoint | What |
|---|---|
| `GET /people` | the person folders: `person`, `cases`, `saved` (cases with papers), `open`, `documents`, `builtAt` |
| `GET /cases?person=&q=&status=open\|closed&downloaded=1\|0&from=&to=&limit=` | the case list, without the papers |
| `GET /cases/:number?person=` | one case in full: details, story, `facts`, every paper |
| `GET /hearings?person=&from=&to=&cancelled=1` | the hearings ahead, over all cases (the `hearings` part of the timetable) |
| `GET /calendar?person=&from=&to=&cancelled=1&kind=hearings\|tasks` | **the timetable** (2026-12-13): `{ hearings, tasks, checks }` — see below |
| `GET /documents?person=&number=&q=&type=&key=1\|0&from=&to=&limit=` | papers by words, newest first |
| `GET /documents/:documentID/text?max=` | the plain text of one paper (default 40,000 characters: the start and the end) |
| `GET /files/:driveId?download=1` | the PDF itself (`inline`, or `attachment` with `download=1`) |

### A case

`caseID`, `number` ("68499-05-26"), `name` (claimant נ' defendant), `court`, `type`, `subject`, `status` ("פתוח" /
"סגור"), `opened`, `closed`, `folder`, `person`, `people` (a case that sits in two people's folders is ONE row; the copy
with more papers is used), `downloaded` (false = on the court site's list, papers not saved), `scope` (`all`, or
`claim_and_verdict`: for a closed case only the opening paper and the verdict were saved — owner 2026-11-17),
`complete`, `documents` (a count in the list, the papers in `/cases/:number`), `keyPapers`, `firstDate`, `lastDate`,
`summary` (1–2 sentences), `history` (the long story), `outcome`, `amount`, `parties` `[{ role, name }]`, `judges`,
`sittings` (the court's own hearing list — since 2026-12-13 read by the Joya extension for every open case on every update
run; `sittingsAt` = when; a row: `date` dd/mm/yyyy, `time`, `type` (the site's `sittingTypeName`), `status` (`sittingActivityStatusName`:
נקבע / התקיים / לא התקיים / בוטל …), `judge`, `hall` (= the site's `sittingAddress` — the court's street address; the site has no hall
field), `typeNote`, `court`, `link` (the Zoom link of a video hearing), `postponed`, `isFuture`, `documentID` (the protocol) — the field
names confirmed on 2026-12-24), `sittingsPartial` `{ half: "past" | "future", at }` when the last update got only one of the site's two
lists — the other half is what an earlier update stored; note that the site answers 500 with an empty body to the FUTURE list of every case
with no hearing ahead, which the extension reads as an empty list since 1.5.3, so a partial read is rare), `missing` (papers the site refuses).

In the list each row also has `verdictDate`, `lastDecisionDate`, `nextHearing`, `nextDateMentioned`, `nextTask`,
`tasksAhead`, `checks` (a count), and `match` (the score) when `q` is given.

`facts` (in `/cases/:number`):

- `verdict` — the last paper of type פסק דין / גזר דין / הכרעת דין: `documentID`, `date`, `type`, `description`, `result`, `file` (the Drive id).
- `lastDecision` — the last החלטה or verdict.
- `nextHearing` — the first hearing of the timetable from today on that is not cancelled (בוטל) or moved (נדחה);
  `hearings` — the case's whole timetable of hearings (see `/calendar`); `tasks` — its deadlines and follow-up dates;
  `checks` — the disagreements; `courtAt` — the date of the court list snapshot; `hasEvents` — its papers were read for dates.
- `datesMentioned` — the OLD loose reading (future dates the last four decisions' descriptions mention, with the sentence);
  only for a case whose papers were not read for dated events yet.
- `hearingNotices` — the last three summons papers.

### A paper

`documentID`, `date`, `type`, `detail`, `by`, `kind` (`document` / `attachment`), `attachmentOf`, `file` (the file
name), `pages`, `hasText`, `textSource` (`pdf` / `ocr` / `copy`), `key` (a paper the AI read: claim, indictment, appeal,
defence, decision, verdict), `description`, `descriptionSource` (`ai`, or `rule` = type + detail + sender), `result`,
`amount`, `driveId`, `textDriveId`, `events` (a decision / verdict / protocol / summons / clerk notice of an open case:
the dated events the AI read out of it — `[{ kind: hearing | deadline | followup | other, date, time, what, who: us | other |
court | all, status: set | moved | cancelled, movedFrom, where, quote, verified: written | counted }]`; `written` = the date is
written in the paper, `counted` = computed from a count of days the paper gives).

### Finding a case by words (`q`)

Every word must be found. Order of strength: the case number (also its first part, "68499") → a name of the case or of
a party, exact letters → the same name by its **consonant skeleton**, so another spelling or Latin letters still find it
("בלודמן" = "בלדמן" = "baldman" = "Bludman") → subject, court, type, judge → the summary and the story. Several
spellings can be given apart by `|`; the best one counts.

### `/calendar` — the timetable (owner 2026-12-13: "it is crucial to be accurate about when and where discussions take place … tasks are generated from decisions")

`admin/server/modules/legalCalendar.js` (pure; tests `node --test scripts/test_legal_calendar.js`). Per case, two sources
merged, **the newer statement wins**:

1. the court's own hearing list (`sittings`, `sittingsAt`) — date, hour, kind, status, judge, hall (the court's address), the Zoom
   `link`; a case whose last update got one half of the list only (`sittingsPartial`) gets a check that says which half is the older snapshot;
2. the dated `events` of its papers (`events.mjs`), oldest paper first so a later paper overrides an earlier one: a hearing
   `moved` marks the old date נדחה (`movedTo`) and adds the new one; `cancelled` marks the date בוטל; `set` adds the date
   (or fills the hour / kind / hall of the court's row). A paper NEWER than the court list snapshot may move or cancel a
   court hearing; a court list newer than the paper wins and the disagreement goes to `checks` (`why`, the paper) — a
   hearing a paper sets that the newer court list lacks also carries `check: "לא מופיע ביומן בית המשפט"`. The same day
   appears once (the court's two rows of one day fold into one, `alsoStatuses`).

`hearings[]`: `number, name, court, caseStatus, person, people, date, time, type, status, judge, hall, link, source ("court" |
"paper" | "decision"), papers [{ documentID, date, type, quote, file }], movedTo, check, alsoStatuses`. Cancelled / moved
rows only with `cancelled=1`. `source "decision"` = the old loose reading, only for an open case whose papers were not
read for events yet and that has no court list.
`tasks[]` (OPEN cases only): `key` (stable: case | paper | date | the words), `date, time, kind (deadline | followup |
other), kindHe, what, who (us | other | court | all), whoHe, where, quote, from { documentID, date, type, file }, also` (the
same task in a second paper — a decision and its stamped copy), `verified`. Nothing here is a task's state: Joya keeps
the done marks (`joya_settings` "legalTasks").
`checks[]`: `number, name, date, why, from, person`.
Without `from` the list starts today; `kind=hearings|tasks` leaves the other part empty.

### `/hearings`

The `hearings` part of `/calendar` (kept for the old callers).

### `/files/:driveId`

Only Drive ids that a catalog lists are served; any other id answers 404. The caller needs no Drive access.

## Joya HQ

`hq/src/services/source.js` `legal()` / `legalFile()` → `hq/src/services/legal.js` (calcs `legal_cases`, `legal_case`,
`legal_hearings`, `legal_tasks`, `legal_documents`, `legal_document`; chain admin only) and the routes `/api/joya/legal/*`
(`hq/src/routes.js`) behind the Legal page (`hq/client/pages/Legal.js`; the "לוח זמנים" tab = `/calendar` + the tasks' done
marks). See `hq/README.md` → "Legal".
