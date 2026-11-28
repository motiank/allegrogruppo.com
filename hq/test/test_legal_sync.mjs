// node --test test/test_legal_sync.mjs — the run summary is stored as valid JSON however long it is
import test from 'node:test';
import assert from 'node:assert/strict';
import { compact } from '../src/services/legalSync.js';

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
