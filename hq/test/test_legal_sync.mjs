// node --test test/test_legal_sync.mjs — the run summary is stored as valid JSON however long it is
import test from 'node:test';
import assert from 'node:assert/strict';
import { compact, extensionCheck, REQUIRED_EXTENSION } from '../src/services/legalSync.js';

test('a summary with hundreds of failures is cut by rows, not as text, and keeps the counts', () => {
  const failedPapers = Array.from({ length: 277 }, (_, i) => ({ case: `${1000 + i}-10-26`, doc: 500000000 + i, type: 'החלטה', why: 'the site answered 403' }));
  const failedCases = Array.from({ length: 3 }, (_, i) => ({ case: `${i}-01-25`, why: 'the paper folder link was not found' }));
  const s = compact({ person: 'eatalia', casesPlanned: 27, casesChecked: 24, newPapers: 0, failedPapers, failedCases });
  assert.equal(s.casesChecked, 24);
  assert.equal(s.failedPapersCount, 277);
  assert.equal(s.failedPapers.length, 40);
  assert.deepEqual(s.failedPapersWhy, { 'the site answered 403': 277 });
  assert.equal(s.failedCasesCount, 3);
  assert.equal(s.failedCases.length, 3);
  assert.ok(JSON.stringify(s).length < 20000);
});

test('a short summary stays as it is; a value that is not an object gives null', () => {
  const s = compact({ casesChecked: 2, newPapers: 1, failedPapers: [{ case: 'a', why: 'x' }], failedCases: [] });
  assert.equal(s.failedPapers.length, 1);
  assert.equal(s.failedPapersCount, 1);
  assert.deepEqual(s.failedCasesWhy, {});
  assert.equal(compact(null), null);
  assert.equal(compact('text'), null);
});

test('a summary too long even after the cut is still valid JSON', () => {
  const big = { note: 'x'.repeat(30000), failedPapers: [] };
  const s = compact(big, 20000);
  assert.deepEqual(s, { truncated: true });
  const mid = { note: 'x'.repeat(19000), failedPapers: Array.from({ length: 40 }, (_, i) => ({ case: `${i}`, why: 'w'.repeat(50) })) };
  const m = compact(mid, 20000);
  assert.equal(m.failedPapersCount, 40);
  assert.equal('failedPapers' in m, false);
});

// a run starts without a person; the extension names the archive after it has seen whose court login it is
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('start without a person, setPerson from the login, finish: a run without a person fails', async () => {
  const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'joya-legal-inbox-'));
  process.env.JOYA_LEGAL_INBOX = inbox;
  const sync = await import('../src/services/legalSync.js?inbox=' + encodeURIComponent(inbox));
  const b = sync.start({ by: 'eatalia' });
  assert.equal(b.person, null);
  assert.equal(b.state, 'open');
  // papers cannot come before the archive is known
  assert.throws(() => sync.putCase(b.id, { caseID: 1, number: '1-01-26', rows: [] }), /setPerson/);
  // the login matched nobody → the run closes as failed
  const gone = sync.finish(b.id, { casesChecked: 0 });
  assert.equal(gone.state, 'failed');
  assert.match(gone.error, /did not match/);
  // a second run: the login is itzik's
  const c = sync.start({ by: 'eatalia' });
  assert.throws(() => sync.setPerson(c.id, { person: 'Itzik!' }), /bad person/);
  const named = sync.setPerson(c.id, { person: 'itzik', siteUser: 'שלום יצחק' });
  assert.equal(named.person, 'itzik');
  assert.equal(named.siteUser, 'שלום יצחק');
  assert.throws(() => sync.setPerson(c.id, { person: 'moti' }), /belongs to itzik/);
  assert.deepEqual(sync.putCase(c.id, { caseID: 7, number: '7-01-26', name: 'x', rows: [{ DocumentID: 5, DocumentType: 'החלטה' }] }), { ok: true, rows: 1 });
  // the agent sees only runs with a person that are ready
  assert.equal(sync.agentPoll({ host: 'pc' }).batch, null);
  const done = sync.finish(c.id, { casesChecked: 1, newPapers: 0 });
  assert.equal(done.state, 'done'); // nothing new → closed at once
  // the court's hearing list (2026-12-13): a run with no new paper but with the lists is still handed to the agent, which refreshes them
  const f = sync.start({ by: 'eatalia' });
  sync.setPerson(f.id, { person: 'itzik' });
  sync.putCase(f.id, { caseID: 8, number: '8-01-26', name: 'y', rows: [{ DocumentID: 9, DocumentType: 'החלטה' }] });
  const put = sync.putCase(f.id, { caseID: 8, number: '8-01-26', sittings: [{ date: '21/12/2026', time: '09:00', type: 'קדם משפט', status: 'נקבע', judge: 'שופט א', hall: 'אולם 2', isFuture: true, extra: 'dropped' }, { date: 'bad' }], judges: 'שופט א' });
  assert.deepEqual(put, { ok: true, rows: 1, sittings: 1 }); // the rows of the first call are kept, the bad date dropped
  assert.equal(sync.finish(f.id, { casesChecked: 1, newPapers: 0 }).state, 'ready');
  const polled = sync.agentPoll({ host: 'pc' }).batch;
  const mc = polled.manifest.cases.find((x) => x.number === '8-01-26');
  assert.deepEqual(mc.sittings, [{ date: '21/12/2026', time: '09:00', type: 'קדם משפט', status: 'נקבע', judge: 'שופט א', hall: 'אולם 2', isFuture: true }]);
  assert.ok(mc.sittingsAt && mc.judges === 'שופט א' && mc.rows.length === 1);
  assert.equal(mc.sittingsPartial, undefined);
  // one of the site's two lists did not answer (2026-12-24): the half that did is stored with `sittingsPartial`; a Zoom link and the address come along, a non-http link is dropped
  sync.agentReport(f.id, { state: 'done', result: { sittingsCases: 1 } });
  const g = sync.start({ by: 'eatalia' });
  sync.setPerson(g.id, { person: 'itzik' });
  const half = sync.putCase(g.id, { caseID: 8, number: '8-01-26', sittings: [{ date: '13/01/2027', time: '11:00', type: 'קדם משפט', status: 'נקבע', judge: 'שופט א', hall: 'רח\' הדוגמה 1, חיפה', link: 'https://zoom.example/j/1', typeNote: 'דיון מקדמי', court: 'המחוזי', isFuture: true }, { date: '01/01/2027', time: '', type: '', status: '', judge: '', hall: '', link: 'javascript:x' }], sittingsPartial: 'future' });
  assert.deepEqual(half, { ok: true, rows: 0, sittings: 2 }); // a new run: no rows were sent yet
  const stored = JSON.parse(fs.readFileSync(path.join(inbox, g.id, 'batch.json'), 'utf8')).cases['8-01-26'];
  assert.equal(stored.sittingsPartial, 'future');
  assert.deepEqual(stored.sittings[0], { date: '13/01/2027', time: '11:00', type: 'קדם משפט', status: 'נקבע', judge: 'שופט א', hall: 'רח\' הדוגמה 1, חיפה', typeNote: 'דיון מקדמי', court: 'המחוזי', link: 'https://zoom.example/j/1', isFuture: true });
  assert.equal(stored.sittings[1].link, undefined);
  assert.equal(sync.finish(g.id, { casesChecked: 1, newPapers: 0 }).state, 'ready');
  sync.agentReport(g.id, { state: 'done', result: { sittingsCases: 1 } });
  // a run still open for itzik is replaced when a new run turns out to be itzik's too
  const d = sync.start({ by: 'eatalia' });
  const e = sync.start({ by: 'eatalia' });
  sync.setPerson(d.id, { person: 'itzik' });
  sync.setPerson(e.id, { person: 'itzik' });
  assert.equal(sync.listBatches().find((x) => x.id === d.id).state, 'failed');
  fs.rmSync(inbox, { recursive: true, force: true });
});

test('the required extension version is the repo manifest\'s; an older loaded copy fails the check, a newer or unknown one passes', () => {
  assert.match(String(REQUIRED_EXTENSION), /^\d+\.\d+\.\d+$/);
  assert.equal(extensionCheck('1.3.4', '1.5.1').ok, false);
  assert.equal(extensionCheck('1.5.0', '1.5.1').ok, false);
  assert.equal(extensionCheck('1.5.1', '1.5.1').ok, true);
  assert.equal(extensionCheck('1.10.0', '1.5.1').ok, true); // numeric parts, not text
  assert.equal(extensionCheck('2.0', '1.5.1').ok, true);
  assert.deepEqual(extensionCheck(null, '1.5.1'), { required: '1.5.1', loaded: null, ok: true });
  assert.equal(extensionCheck(REQUIRED_EXTENSION).ok, true);
});
