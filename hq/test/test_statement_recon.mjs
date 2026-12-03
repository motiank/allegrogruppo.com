// The התאמת כרטסות page's pure helpers (lib/statementRecon.js): the sections, the filters, the totals.
//   node --test hq/test/test_statement_recon.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chequeNumberOf, detailKey, sectionRows, filterRows, totalsOf, kindFacets, periodOf, summaryOf, howKey, detailFacets, attachArchive, attachBankPaid, verifyTransfers, isTransfer } from '../lib/statementRecon.js';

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

test('sectionRows: a line whose reference is 0 shows its אסמכתא 2; a cheque is read from reference 1 only', () => {
  const s = sectionRows({ perspective: 'supplier', onlyOurs: [
    { date: '2026-09-30', reference: 0, reference2: 70821, description: 'סוסון הים', kind: 'charge', amount: 2500 },
    { date: '2026-10-02', reference: 0, reference2: 12345, description: '', kind: 'payment', amount: 900 }, // a payment with no cheque number in reference 1
    { date: '2026-10-03', reference: 16272, description: 'שיק', kind: 'payment', amount: 800 },
  ], onlyTheirs: [], amountDiffers: [], pageOnly: { matched: [{ theirs: { date: '2026-09-30', reference: '70821', description: 'inv', kind: 'charge', amount: 2500 }, ours: { date: '2026-09-30', reference: 0, reference2: 70821, description: 'x', kind: 'charge', amount: 2500 }, how: 'amount and number' }] } });
  assert.equal(s.onlyOurs[0].reference, '70821');
  assert.equal(s.onlyOurs[1].reference, '12345');
  assert.equal(s.onlyOurs[1].oursCheque, undefined);
  assert.equal(s.onlyOurs[2].oursCheque, '16272');
  assert.equal(s.matched[0].oursReference, '70821');
});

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

test('the details facets and filter (the details column header)', () => {
  const s = sectionRows(cmp);
  const all = [...s.onlyOurs, ...s.onlyTheirs, ...s.matched];
  assert.deepEqual(detailFacets(all), [{ name: 'חשבונית', count: 2 }, { name: 'תשלום', count: 1 }, { name: 'invoice', count: 1 }, { name: 'payment', count: 1 }]);
  assert.equal(filterRows(all, { details: ['חשבונית'] }).length, 2);
  assert.equal(filterRows(all, { details: new Set(['payment']) })[0].section, 'matched');
  assert.equal(filterRows([{ description: '', oursDescription: '', kind: 'charge', amount: 1 }], { details: ['—'] }).length, 1);
});

test('attachArchive: a scanned cheque by number and amount, else by amount and date; charges and hinted rows are left alone', () => {
  const s = sectionRows(cmp);
  const archive = [
    { cheque: '77', date: '2026-02-13', amount: -1000, payee: 'מיט', inBooks: true, imageId: 'IMG77', image: 'https://x/77' },
    { cheque: '9999', date: '2026-02-10', amount: -1000, payeeGuess: 'משהו', inBooks: false, imageId: 'IMG99' },
    { cheque: '5000', date: '2026-02-10', amount: -300.5, payee: 'x', imageId: 'IMG5' }, // the amount of a CHARGE row: never
  ];
  const n = attachArchive(s, archive);
  assert.equal(n, 1);
  const m = s.matched.find((x) => x.oursReference === '77');
  assert.equal(m.archiveCheque.imageId, 'IMG77');
  assert.equal(m.archiveCheque.byNumber, true);
  assert.equal(m.archiveCheque.amount, 1000);
  assert.equal(s.onlyTheirs[0].archiveCheque.cheque, '16272'); // kept from the calc
  assert.equal(s.onlyTheirs[1].archiveCheque, undefined); // a charge
  // by amount and date when no number fits
  const s2 = sectionRows({ onlyOurs: [{ date: '2026-03-01', reference: '', description: 'העברה', kind: 'payment', amount: 250 }, { date: '2025-01-01', reference: '', description: 'ישן', kind: 'payment', amount: 250 }] });
  assert.equal(attachArchive(s2, [{ cheque: '1', date: '2026-03-20', amount: -250, payee: 'p', imageId: 'I' }]), 1);
  assert.equal(s2.onlyOurs[0].archiveCheque.byNumber, false);
  assert.equal(s2.onlyOurs[0].archiveCheque.unsure, undefined);
  assert.equal(s2.onlyOurs[1].archiveCheque, undefined);
  assert.equal(attachArchive(s2, null), 0);
  // Hashavshevet keeps the last digits of the number: "345" fits cheque 10345 when the amount fits too
  const s3 = sectionRows({ onlyOurs: [{ date: '2026-03-01', reference: '345', description: 'שיק', kind: 'payment', amount: 30295.27 }] });
  assert.equal(attachArchive(s3, [{ cheque: 10345, date: '2025-06-03', amount: -30295.27, payee: 'p', imageId: 'I' }]), 1);
  assert.equal(s3.onlyOurs[0].archiveCheque.byNumber, true);
});

test('attachBankPaid: a cheque line of the bank page with the number and the amount marks the row paid; an archive cheque counts too', () => {
  const s = sectionRows({
    onlyOurs: [
      { date: '2026-01-10', reference: '1513', description: 'שיק', kind: 'payment', amount: 31392 },
      { date: '2026-01-12', reference: '1514', description: 'שיק', kind: 'payment', amount: 500 },
      { date: '2026-01-12', reference: '', description: 'העברה', kind: 'payment', amount: 700, archiveCheque: { cheque: '20001', bankDate: '2026-01-20', imageId: 'I' } },
      { date: '2026-01-15', reference: '9', description: 'חשבונית', kind: 'charge', amount: 31392 },
    ],
  });
  const bank = [
    { date: '2026-01-14', reference: '0001513', action: 'שיק', moneyOut: 31392 },
    { date: '2026-01-14', reference: '1514', action: 'שיק', moneyOut: 499 }, // another amount
    { date: '2026-02-01', reference: '1513', action: 'שיק', moneyOut: 31392 }, // the same number again, farther away
  ];
  assert.equal(attachBankPaid(s, bank), 2);
  assert.deepEqual(s.onlyOurs[0].paid, { date: '2026-01-14', reference: '0001513', source: 'bank' });
  assert.equal(s.onlyOurs[1].paid, undefined);
  assert.deepEqual(s.onlyOurs[2].paid, { date: '2026-01-20', reference: '20001', source: 'archive' });
  assert.equal(s.onlyOurs[3].paid, undefined);
  assert.equal(filterRows(s.onlyOurs, { q: 'נפרע' }).length, 1); // the cheque; the transfer (העברה) is "מאומת"
  assert.equal(filterRows(s.onlyOurs, { q: 'מאומת' }).length, 1);
  assert.equal(attachBankPaid(s, null), 0);
});

test('verifyTransfers: every transfer claimed on either side needs a bank line with the amount near the date; each bank line answers once', () => {
  assert.ok(isTransfer({ description: 'העברה לאחר', reference: '' }));
  assert.ok(isTransfer({ description: 'ה.ב', reference: '' }));
  assert.ok(isTransfer({ description: 'תשלום', reference: '402699832' }));
  assert.ok(!isTransfer({ description: 'שיק', reference: '1513' }));
  const s = sectionRows({
    onlyOurs: [
      { date: '2026-01-10', reference: '402699832', description: 'העברה לאחר', kind: 'payment', amount: 21649 },
      { date: '2026-02-10', reference: '', description: 'העברה', kind: 'payment', amount: 5000 },
      { date: '2026-03-10', reference: '', description: 'העברה', kind: 'payment', amount: 5000 }, // the same amount a month later: no second bank line
      { date: '2026-03-10', reference: '1513', description: 'שיק', kind: 'payment', amount: 777 }, // a cheque: not a transfer
    ],
    onlyTheirs: [{ date: '2026-02-12', reference: 'ZK1', description: 'ה.ב', kind: 'payment', amount: 900 }],
  });
  const bank = [
    { date: '2026-01-10', reference: '402699832', action: 'העברה לאחר', moneyOut: 21649 },
    { date: '2026-02-08', reference: '77', action: 'העברה מהבנק', moneyOut: 5000 },
    { date: '2026-02-08', reference: '78', action: 'שיק', moneyOut: 900 }, // not a transfer line, but the only one with the amount near the date → counts
  ];
  attachBankPaid(s, bank); // the first one is paid by number already
  const v = verifyTransfers(s, bank);
  assert.deepEqual(v, { total: 4, found: 3, missing: 1 });
  assert.equal(s.onlyOurs[0].paid.source, 'bank');
  assert.deepEqual(s.onlyOurs[1].paid, { date: '2026-02-08', reference: '77', source: 'bank', by: 'amount+date' });
  assert.equal(s.onlyOurs[2].bankMissing, true);
  assert.equal(s.onlyOurs[3].bankMissing, undefined);
  assert.equal(s.onlyTheirs[0].paid.reference, '78');
  assert.equal(filterRows(s.onlyOurs, { q: 'לא נמצא בבנק' }).length, 1);
  assert.deepEqual(verifyTransfers({ a: [] }, null), { total: 0, found: 0, missing: 0 });
});

test('our cheque lines read "שיק <number>" (owner 2026-12-02): empty / "0" / a cheque word + a short reference; a transfer, a charge or reference 0 are left; the type "0" is dropped', () => {
  const s = sectionRows({
    onlyOurs: [
      { date: '2026-04-03', reference: '15957', description: '', type: '0', kind: 'payment', amount: 16143 },
      { date: '2025-09-08', reference: '1513', description: 'שיק.', type: '0', kind: 'payment', amount: 31391.85 },
      { date: '2026-04-16', reference: '12036', description: 'שיק 12036', kind: 'payment', amount: 8956.71 },
      { date: '2025-06-26', reference: '402699832', description: 'העברה לאחר', type: '0', kind: 'payment', amount: 21648.9 },
      { date: '2025-08-31', reference: '0', description: "הוצ'", kind: 'payment', amount: 2.32 },
      { date: '2026-05-01', reference: '7001', description: '', type: 'ת', kind: 'charge', amount: 100 },
    ],
    matched: [{ theirs: { date: '2026-01-04', reference: '3', description: 'שיקים ממשמרת', kind: 'payment', amount: 20034.45 }, ours: { date: '2026-01-08', reference: '14204', description: 'שיק', kind: 'payment', amount: 20034.45 }, how: 'amount and date (45 days)' }],
  });
  assert.deepEqual(s.onlyOurs.map((r) => [r.description, r.oursCheque || null, r.type || null]), [
    ['שיק 15957', '15957', null], ['שיק 1513', '1513', null], ['שיק 12036', '12036', null], ['העברה לאחר', null, null], ["הוצ'", null, null], ['', null, 'ת'],
  ]);
  assert.equal(s.matched[0].oursDescription, 'שיק 14204');
  assert.equal(s.matched[0].description, 'שיקים ממשמרת');
  assert.equal(chequeNumberOf('00345', '0', 'payment'), '345');
  assert.equal(chequeNumberOf('345', 'זיכוי', 'payment'), null);
  // one entry "שיק" in the details filter for all of them
  assert.deepEqual([...new Set(s.onlyOurs.slice(0, 3).map(detailKey))], ['שיק']);
  assert.equal(filterRows(s.onlyOurs, { details: new Set(['שיק']) }).length, 3);
  assert.equal(filterRows(s.onlyOurs, { q: '1513' }).length, 1);
});
