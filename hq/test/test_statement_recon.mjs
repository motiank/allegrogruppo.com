// The התאמת כרטסות page's pure helpers (lib/statementRecon.js): the sections, the filters, the totals.
//   node --test hq/test/test_statement_recon.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionRows, filterRows, totalsOf, kindFacets, periodOf, summaryOf, howKey } from '../lib/statementRecon.js';

const cmp = {
  perspective: 'supplier',
  onlyOurs: [{ date: '2026-01-20', reference: '5001', description: 'חשבונית', kind: 'charge', amount: 500 }],
  onlyTheirs: [
    { date: '2026-02-01', reference: '', description: 'תשלום', kind: 'payment', amount: 1200, archiveCheque: { cheque: '16272', bankDate: '2026-02-03', payee: 'מיט', imageId: 'A' } },
    { date: '2026-02-15', reference: '5100', description: 'חשבונית', kind: 'charge', amount: 300.5 },
  ],
  amountDiffers: [{ theirs: { date: '2026-03-01', reference: '5200', description: 'חשבונית', kind: 'charge', amount: 1000 }, ours: { date: '2026-03-02', reference: '5200', description: 'חש', kind: 'charge', amount: 900 }, difference: 100 }],
  pageOnly: { matched: [
    { theirs: { date: '2026-01-05', reference: '1001', description: 'invoice', kind: 'charge', amount: 1000 }, ours: { date: '2026-01-06', reference: '1001', description: 'inv', kind: 'charge', amount: 1000 }, how: 'amount and number' },
    { theirs: { date: '2026-02-10', reference: '', description: 'payment', kind: 'payment', amount: 1000 }, ours: { date: '2026-02-12', reference: '77', description: 'cheque', kind: 'payment', amount: 1000 }, how: 'amount and date (45 days)' },
  ] },
};

test('sectionRows: four flat lists, pairs carry both sides, the matched pairs come from pageOnly', () => {
  const s = sectionRows(cmp);
  assert.deepEqual(Object.keys(s), ['onlyOurs', 'onlyTheirs', 'amountDiffers', 'matched']);
  assert.equal(s.onlyOurs[0].section, 'onlyOurs');
  assert.equal(s.onlyTheirs[0].archiveCheque.cheque, '16272');
  assert.deepEqual(s.amountDiffers[0], { id: 'amountDiffers-0', section: 'amountDiffers', date: '2026-03-01', reference: '5200', description: 'חשבונית', kind: 'charge', oursDate: '2026-03-02', oursReference: '5200', oursDescription: 'חש', amount: 1000, theirsAmount: 1000, oursAmount: 900, difference: 100 });
  assert.equal(s.matched.length, 2);
  assert.equal(s.matched[0].how, 'number');
  assert.equal(s.matched[1].how, 'date');
  assert.equal(howKey('amount, a one-off (another date)'), 'oneOff');
  // a result that still carries matched at the top (the shared rules' own output) works too
  assert.equal(sectionRows({ matched: cmp.pageOnly.matched }).matched.length, 2);
  assert.deepEqual(sectionRows(null).matched, []);
});

test('totals, kind facets and the period', () => {
  const s = sectionRows(cmp);
  assert.deepEqual(totalsOf(s.onlyTheirs), { count: 2, charges: 300.5, payments: 1200, net: -899.5, difference: 0 });
  assert.equal(totalsOf(s.amountDiffers).difference, 100);
  assert.deepEqual(kindFacets(s.onlyTheirs), [{ kind: 'charge', count: 1 }, { kind: 'payment', count: 1 }]);
  assert.deepEqual(periodOf([...s.onlyOurs, ...s.matched]), { from: '2026-01-05', to: '2026-02-12' });
  assert.deepEqual(periodOf([]), { from: null, to: null });
});

test('filters: words over both sides, the amount and the cheque; kinds; a day window that either side may satisfy', () => {
  const s = sectionRows(cmp);
  assert.equal(filterRows(s.onlyTheirs, { q: '16272' }).length, 1);
  assert.equal(filterRows(s.onlyTheirs, { q: 'מיט' }).length, 1);
  assert.equal(filterRows(s.onlyTheirs, { q: '300.5' }).length, 1);
  assert.equal(filterRows(s.matched, { q: 'cheque' }).length, 1);
  assert.equal(filterRows(s.matched, { q: '1001 inv' }).length, 1);
  assert.equal(filterRows(s.matched, { q: '1001 nothing' }).length, 0);
  assert.equal(filterRows(s.onlyTheirs, { kinds: ['payment'] }).length, 1);
  assert.equal(filterRows(s.onlyTheirs, { kinds: new Set() }).length, 2);
  assert.equal(filterRows(s.matched, { from: '2026-02-11', to: '2026-02-28' }).length, 1); // ours 02-12 is inside, theirs 02-10 is not
  assert.equal(filterRows(s.matched, { from: '2026-01-01', to: '2026-01-31' }).length, 1);
  assert.equal(filterRows(s.onlyOurs, { from: 'bad', to: null }).length, 1);
});

test('summaryOf: the short record of a company result', () => {
  const sm = summaryOf({ companyKey: 'pastalina', company: 'פסטה לינה', account: { key: '30001', name: 'מיט בע"מ' }, perspective: 'supplier', period: { from: '2026-01-01', to: '2026-03-31' }, theirs: { party: null }, counts: { matched: 2 }, balance: { difference: 5 } });
  assert.equal(sm.party, 'מיט בע"מ');
  assert.equal(sm.perspective, 'supplier');
  assert.equal(sm.counts.matched, 2);
});
