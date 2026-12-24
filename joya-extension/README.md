# Joya Update — the browser extension (נט המשפט + בנק הפועלים)

A small Chrome extension (owner 2026-11-19, bank part 2026-11-22). It is started only from the Joya HQ **System**
page, and it does two jobs:

- **Legal update** ("עדכון משפטי – נט המשפט"): brings new court papers from נט המשפט into the legal archive that Joya
  HQ shows in its Legal area.
- **Bank update** ("עדכון מהבנק – בנק הפועלים"): brings the new moves of every configured bank account (`shared/
  restaurants.json` → `bank_accounts`) and the pictures of the paid cheques the Drive archive does not hold yet from
  the Bank Hapoalim business site into the admin.

In both jobs **you log in yourself** in a normal tab; the extension never reads or fills a login, never clicks a
button of the site, and saves nothing on this computer.

## The legal update

1. Joya HQ → System → "עדכן מנט המשפט" (the card shows only in a Chrome that has this extension — never on a phone).
2. The extension opens נט המשפט in a normal tab. You log in (government login, phone approval).
2b. It finds out whose login it is (since 1.2.0, no archive picker): the ID number the personal area shows at the top is
   hashed with each archive's salt and compared with the archive's `idHash` (the number itself goes nowhere; the owner keeps
   it in `~/legal/people/<person>/person.json`). Without a number, or with no match and an archive without a hash, it opens a
   probe case of each archive — a case only that person is a party of — and the one whose "תיק נייר" opens names the archive. A login that matches no archive
   stops the run with a clear message (log out on the site, log in with the right user, press the button again).
3. For every OPEN case of that archive it opens the case's paper folder and reads the paper list (the old interface has
   the complete list), then fetches every missing paper from the old interface itself while the tab shows that case
   (since 1.4.0, 2026-11-30): the page sends the same request the "הורדת מסמך" icon sends, the site answers with the
   file's link (a signed address at its file store), the extension reads that link from the browser's request log
   (`webRequest` permission) and fetches the file — a real text PDF. A request sent by the extension itself was refused
   (403) since 2026-11-21; the page's own request is answered. A paper the old interface refuses ("not available now")
   waits for:
3b. the same tab switches to the NEW interface (the site's own link, same login; since 1.3.0, owner 2026-11-28) and asks
   its data service for the pages of every paper left. Before a case's first paper it opens the case there the way
   the interface does (its lists of decisions, motions and hearings) — the service gives pages only for a case opened
   like this in the session (found 2026-11-29). The pages come as pictures; the extension makes one PDF of them
   (`pdf_pages.js`) and sends it to Joya HQ through the open Joya page (keep that page open). A paper the new
   interface does not list (case-level papers such as כתב תביעה, automatic confirmations, most hearing notices) is
   reported as "not in the new interface (only the old one has it)". A case with NO paper folder in the old interface
   (insolvency cases — חדל"ת, פר"ק; 2026-11-30) is listed here instead: the case's own lists (documents, decisions,
   motions, hearings) become its paper list, sent to Joya in the same row shape, and every missing paper comes as pages.
3c. the COURT'S OWN HEARING LIST of every open case (since 1.5.0, owner 2026-12-13: "it is crucial to be accurate about when
   and where discussions are going to take place"): in the new interface the extension reads each case's two Sittings lists
   (past, future — date, hour, kind, status נקבע / נדחה / בוטל, judge, hall; `court_new.js` `openCase` with `sittingsOnly`) and
   sends them as the case's `sittings` (`POST /legal/sync/:id/case`, no papers). The archive replaces its stored list with
   them on every run, so the timetable in Joya always starts from the court's calendar; the papers' decisions add to it.
   A run with no new paper but with the lists is still handed to the agent. Phase `calendar` on the card; the run summary
   carries `calendarCases`, `calendarFailed` and `calendarSample` (the first row as the site sent it, with its raw field
   names — read it after the first real run: the field names were last seen on 2026-11-16).
4. Joya HQ keeps the papers in an inbox until the legal agent on the owner's computer (`~/legal/_tools/sync_agent.mjs`,
   cron) files them, reads their text (OCR), writes the descriptions, reads the dated events out of every decision /
   protocol / summons (`events.mjs`, 2026-12-13), rebuilds the catalog and copies them to Drive.
   The System page shows the state: בהורדה → ממתין לעיבוד → בעיבוד → הושלם.

Not covered yet: closed cases, and cases that are not in the archive's list at all (a brand new case).

## The bank update

1. Joya HQ → System → "עדכן מהבנק". Joya asks the admin for the plan: per configured account the last stored bank day
   (the site is asked from 7 days before it, to today; an account with nothing stored starts at 2025-01-01).
2. The extension opens the Poalim business site (`www.bankhapoalim.biz` → `biz2.bankhapoalim.co.il`) in a normal tab.
   You log in (code, password). Logged in = the site's own account service answers JSON.
3. Per account: the extension finds the site's own id of the account (the account list, else the ids the page itself
   used in its calls, with the last number replaced), reads the moves with the site's transactions service in 10-day
   parts (`/ServerServices/current-account/transactions?…&accountId=…`), and hands the rows to Joya. The admin maps
   them to the same row shape as the Excel file of the Upload page and stores only what is new (`bank_transactions`;
   the Upload history gets a row "bank-site <account> <from>..<to>").
4. Per account: Joya asks the admin which paid cheques have no picture in the Drive cheque archive; the extension asks
   the site for each one (`/ServerServices/current-account/cheques/<number>?view=paying&originalEventDate=…&chequeAmount=…`)
   and hands the front picture to Joya → the admin files it in Drive (`<company>/cheques/<payee or _unknown>/<number>.jpg`
   + `index.json`), the payee from the books / Priority; the name is read from the picture later, as before.
   A cheque the bank itself has no picture of (no picture link, or the link answers an empty body — the bank's own page shows
   nothing either; owner 2026-11-28) gets a PLACEHOLDER row in the archive (`POST …/cheque-no-image`) and is never asked again;
   the run counts them (`imagesEmpty`) and the card says how many, the first time only.
5. Done: the System page shows per account the new rows and the pictures. If the bank session ends in the middle (the
   site logs out after some minutes), the extension asks you to log in again and continues.

Not covered yet: the transaction status file (סטטוס עסקאות — the transfers' payees); upload it on the Upload page.
The payee read from the cheque picture is still a separate step.

## The Beecomm update

Beecomm's API gateway refuses the production server's address (403 Forbidden since about 25/11/2026), while a browser in Israel
gets through. So (owner 2026-11-28) the extension can do the Beecomm calls:

1. Joya HQ → System → "עדכן דרך הדפדפן" on the Beecomm card (a Chrome with this extension, version 1.1+). No tab opens and
   there is no login: the server mints a one-hour Beecomm token from its own back-office login.
2. The extension asks Joya for the plan (`POST /api/joya/beecomm/sync/ext/plan`): the admin runs its loader in "plan" mode, which
   only records the requests the nightly load would make (Z reports, orders, items per day, payments per branch per day) for the
   days after the last loaded one, and returns them with the token. "Nothing to load" ends the run at once.
3. The extension POSTs every request to Beecomm from this browser (`beecomm-run.js`; a 401/403 once → a fresh token from Joya) and
   hands each answer to Joya → the admin keeps it for the replay (`…/answer`).
4. `…/finish`: the admin runs the same loader in "replay" mode on the answers — the same saving code as the nightly job — and the
   run shows in the card's list as "דרך הדפדפן". Nothing is saved on this computer. Stop in the middle = nothing is loaded.

## Install (once per computer)

1. Copy the folder `joya-extension/` to the computer (or use the repo's folder).
2. Chrome → `chrome://extensions` → turn on "Developer mode" → "Load unpacked" → choose the folder. (If the old
   `legal-extension` is still loaded, remove it first — this one replaces it.)
3. Reload the Joya HQ page. The System page now shows the update cards (legal, bank, and the browser button on the Beecomm card).
   After every "reload" of the extension in `chrome://extensions`, refresh the Joya page too — an open page keeps a dead link to
   the old extension and the buttons do nothing (the cards say so after 6 seconds).
4. **After every `git pull` that touches this folder, reload the extension** (`chrome://extensions` → ↻). Chrome keeps running the
   copy it loaded last. The legal card compares the loaded version with the version the server's code expects (the repo's
   `manifest.json` at the deployed commit) and turns the button off with a red note when the extension is older — on 2026-12-22/23
   a copy from before 30.11 ran two updates with no court hearing list and no old-interface files, and nothing said so. Every run's
   summary carries `extension` (the version that ran), `calendarCases` (court lists read whole), `calendarPartial` (one of the site's
   two Sittings lists answered, the other gave 500 — the half that answered is sent with `sittingsPartial`; 2026-12-24) and
   `calendarFailed`, `calendarNoFuture` (cases whose future list answered the site's 500-on-empty — read as no hearing ahead, 1.5.3); `calendarSample` = the first raw row (the site's field names: `sittingDate`, `sittingTime`, `sittingTypeName`,
   `sittingActivityStatusName`, `judgeName`, `sittingAddress`, `isVCMeeting` + `vcMeetingLink`, `courtName`, `documentID`).

## Files

- `manifest.json` — permissions: the court site, the court's file storage (Amazon S3, Israel region), the bank sites,
  and the Joya pages.
- `hq.js` — inside the Joya page: marks "installed", passes start / stop (with the job), sends what was fetched to
  Joya with the page's login.
- `court.js`, `court_main.js` — inside the old נט המשפט personal area: search a case, open its paper folder, read the list, the link to the new interface.
- `court_new.js`, `pdf_pages.js` — inside the new interface: a paper's pages from the site's data service → one PDF (JPEG pages, A4).
- `bank.js` — inside the bank site: where the page is, the site's JSON services with the page's login, a picture's bytes.
- `background.js` — the manager of a run (one at a time, either job) and the legal run; `bank-run.js` — the bank run.

Server side: `hq/src/services/legalSync.js` (inbox + agent routes), `hq/client/LegalUpdate.js`; `hq/src/services/bankSync.js`
(pass-through to the admin), `hq/client/BankUpdate.js`, admin `admin/server/modules/bankSync.js` (Local Data API
`/bank/sync/*`, `local_api_readme.md`). Court site facts: the paper list is an ag-Grid (`presentDocumentGrid.gridApi`,
older pages `presentDocumentGridOptions.api`); a paper request is a form postback `_ctl0:btnDownloadDocument` with
`<caseID>&<documentID>&1`, answered by a redirect to a short-lived S3 address — a page script cannot follow it
(CORS), an extension with the host permission can.
