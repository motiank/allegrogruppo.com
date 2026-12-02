// Manpower changes (lib/staffChanges.js, owner 2026-12-03): the months, who left / who is new by the clock times, the
// employee number from the row or the cross list.   node --test hq/test/test_staff_changes.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthEnd, monthBefore, lastFullMonth, changeWindows, personKey, diffWorkers, numberOf, crossMap } from '../lib/staffChanges.js';

test('months: end of month, the month before, the last full month, the two windows', () => {
  assert.equal(monthEnd('2026-02'), '2026-02-28');
  assert.equal(monthEnd('2028-02'), '2028-02-29');
  assert.equal(monthEnd('2026-11'), '2026-11-30');
  assert.equal(monthBefore('2026-01'), '2025-12');
  assert.equal(monthBefore('2026-11'), '2026-10');
  assert.equal(lastFullMonth('2026-12-03'), '2026-11');
  assert.equal(lastFullMonth('2026-01-15'), '2025-12');
  assert.deepEqual(changeWindows('2026-11'), { month: '2026-11', from: '2026-11-01', to: '2026-11-30', prevMonth: '2026-10', prevFrom: '2026-10-01', prevTo: '2026-10-31' });
  assert.throws(() => changeWindows('2026-13'), /YYYY-MM/);
});

test('diffWorkers: left = before and not now, new = now and not before; unlinked clock names count by name', () => {
  const prev = new Map([
    [personKey('1', 'א'), { employeeId: '1', name: 'אבי', hours: 10.123, days: 2 }],
    [personKey('2', 'ב'), { employeeId: '2', name: 'בני', hours: 5, days: 1 }],
    [personKey(null, 'חאזם'), { employeeId: null, name: 'חאזם', hours: 100, days: 20 }],
  ]);
  const cur = new Map([
    [personKey('1', 'א'), { employeeId: '1', name: 'אבי', hours: 12, days: 3 }],
    [personKey('3', 'ג'), { employeeId: '3', name: 'גדי', hours: 7.5, days: 2 }],
  ]);
  const d = diffWorkers(prev, cur);
  assert.deepEqual(d.left.map((x) => [x.name, x.hoursBefore, x.daysBefore]), [['בני', 5, 1], ['חאזם', 100, 20]]);
  assert.deepEqual(d.joined.map((x) => [x.name, x.hoursIn]), [['גדי', 7.5]]);
  assert.equal(d.stayed, 1);
  assert.equal(personKey(null, ' x '), 'n:x');
});

test('numberOf: the row\'s own number first, else the cross list (id beats name), else nothing', () => {
  const cross = crossMap([
    { employeeNumber: '713', linkedBy: 'name', employee: { employeeId: 'A' } },
    { employeeNumber: '714', linkedBy: 'id', employee: { employeeId: 'A' } },
    { employeeNumber: '900', linkedBy: 'name', employee: { employeeId: 'B' } },
    { employeeNumber: '1', linkedBy: null, employee: null },
  ]);
  assert.deepEqual(numberOf({ id: 'A', payrollNumber: '500' }, cross), { employeeNumber: '500', numberBy: 'id' });
  assert.deepEqual(numberOf({ id: 'A', payrollNumber: null }, cross), { employeeNumber: '714', numberBy: 'id' });
  assert.deepEqual(numberOf({ id: 'B', payrollNumber: ' ' }, cross), { employeeNumber: '900', numberBy: 'name' });
  assert.deepEqual(numberOf({ id: 'C' }, cross), { employeeNumber: null, numberBy: null });
  assert.deepEqual(numberOf({ id: 'C' }, null), { employeeNumber: null, numberBy: null });
});
