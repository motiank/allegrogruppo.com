// Unit tests for the pure Joya logic (no DB). Run: node test/test_joya_lib.mjs
import assert from 'assert/strict';
import { parseCsv, toCsv } from '../src/lib/csv.js';
import { applyMapping, parseNumber, parseDate, parseDateTime, suggestMapping } from '../src/lib/fields.js';
import { shiftDemand, forecastUnit } from '../src/lib/demand.js';
import { computeSlot, learnedAdjustments, validateRule } from '../src/lib/staffingRules.js';
import { recommend, convert } from '../src/lib/recommend.js';
import { splitAnswer, cellNumber, fillTotals, floorMoney } from '../lib/answerTables.js';
import { shiftOfCheck, loadByShift, shiftProfile, learnRatios, forecastShifts, staffingActual } from '../src/lib/shiftModel.js';
import { addRow, blankSums, beecommLine, incomeLine, groupByCustomer, isCash, isWoltName } from '../src/lib/vatRules.js';
import { buildVatReport, monthKeys } from '../src/lib/vatIncome.js';
import { buildVatInput, groupRows } from '../src/lib/vatInput.js';
import { buildVatStatement, netLine } from '../src/lib/vatStatement.js';
import { tabsOf, flattenRow, cleanName, cellDate } from '../src/lib/sheetTabs.js';

let n = 0;
const t = (name, fn) => {
  try {
    fn();
    n++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}\n${e.stack}`);
    process.exitCode = 1;
  }
};

console.log('csv + fields');
t('parses BOM, quotes, semicolons, Hebrew headers', () => {
  const { headers, rows } = parseCsv('﻿מספר חשבון;תאריך;סכום\n"A;1";01/10/2026;"1,234.50"\nB2;02/10/2026;\n');
  assert.deepEqual(headers, ['מספר חשבון', 'תאריך', 'סכום']);
  assert.equal(rows[0]['מספר חשבון'], 'A;1');
  assert.equal(rows[1]['סכום'], '');
});
t('numbers: thousands, decimal comma, empty = null (never 0)', () => {
  assert.equal(parseNumber('1,234.50'), 1234.5);
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(parseNumber('1,234'), 1234);
  assert.equal(parseNumber('₪ 99'), 99);
  assert.equal(parseNumber(''), null);
  assert.ok(Number.isNaN(parseNumber('abc')));
});
t('dates: Israeli day/month by default, ISO always', () => {
  assert.equal(parseDate('03/10/2026'), '2026-10-03');
  assert.equal(parseDate('2026-10-03'), '2026-10-03');
  assert.equal(parseDate('10/03/2026', 'MDY'), '2026-10-03');
  assert.ok(Number.isNaN(parseDate('31/02/2026')));
  assert.equal(parseDateTime('03/10/2026 12:05'), '2026-10-03 12:05:00');
});
t('mapping rejects bad rows with a reason; missing diners stay null', () => {
  const rows = [
    { c: 'X1', o: '01/10/2026 12:00', d: '' },
    { c: 'X2', o: 'nonsense', d: '2' },
    { c: '', o: '01/10/2026 13:00', d: '2' },
  ];
  const { records, rejected } = applyMapping('SALES_CHECKS', rows, { check_id: 'c', opened_at: 'o', diners: 'd' });
  assert.equal(records.length, 1);
  assert.equal(records[0].diners, null);
  assert.equal(records[0].business_date, '2026-10-01');
  assert.equal(rejected.length, 2);
});
t('mapping suggestion uses Hebrew synonyms', () => {
  const m = suggestMapping('SALES_ITEMS', ['תאריך', 'קוד פריט', 'כמות', 'סכום']);
  assert.equal(m.business_date, 'תאריך');
  assert.equal(m.item_code, 'קוד פריט');
  assert.equal(m.qty, 'כמות');
});
t('CSV export has a BOM and quotes commas', () => {
  const s = toCsv(['a', 'b'], [['x,y', 1]]);
  assert.ok(s.startsWith('﻿'));
  assert.ok(s.includes('"x,y",1'));
});

console.log('demand');
const morning = { start_time: '08:00:00', end_time: '16:00:00' };
const checks = [
  { opened_at: '2026-10-01 08:10:00', closed_at: '2026-10-01 09:00:00', diners: 2 },
  { opened_at: '2026-10-01 12:05:00', closed_at: '2026-10-01 13:00:00', diners: 4 },
  { opened_at: '2026-10-01 12:30:00', closed_at: '2026-10-01 13:30:00', diners: 3 },
  { opened_at: '2026-10-01 17:00:00', closed_at: '2026-10-01 18:00:00', diners: 9 }, // evening, not in the window
];
t('shift demand units are explicit and exact', () => {
  const d = shiftDemand(checks, morning, '2026-10-01');
  assert.equal(d.values.ORDERS_PER_SHIFT, 3);
  assert.equal(d.values.DINERS_PER_SHIFT, 9);
  assert.equal(d.values.DINERS_PEAK_HOUR, 7);
  assert.equal(d.values.ORDERS_PEAK_HOUR, 2);
  assert.equal(d.values.CONCURRENT_DINERS_PEAK, 7);
});
t('too many missing diner counts → diner units unknown (null), orders still counted', () => {
  const d = shiftDemand([{ opened_at: '2026-10-01 09:00:00', diners: null }, { opened_at: '2026-10-01 10:00:00', diners: 2 }], morning, '2026-10-01');
  assert.equal(d.values.DINERS_PER_SHIFT, null);
  assert.equal(d.values.ORDERS_PER_SHIFT, 2);
  assert.equal(d.missingDiners, 1);
});
t('forecast = median of days WITH data; missing days are listed, not zero', () => {
  const h = [10, null, 30, 20].map((v, i) => ({ date: `2026-09-${10 + i}`, hasData: v != null, demand: v == null ? null : { values: { DINERS_PER_SHIFT: v } } }));
  const f = forecastUnit(h, 'DINERS_PER_SHIFT', 3);
  assert.equal(f.value, 20);
  assert.equal(f.n, 3);
  assert.deepEqual(f.missingDates, ['2026-09-11']);
  assert.equal(forecastUnit([{ date: 'x', hasData: false }], 'DINERS_PER_SHIFT', 3).value, null);
});

console.log('staffing rules');
const rules = [
  { id: 1, locationId: null, shiftCode: null, days: null, roleCode: 'waiter', type: 'RATIO', unit: 'DINERS_PER_SHIFT', params: { per: 40 }, active: true },
  { id: 2, locationId: null, shiftCode: null, days: null, roleCode: 'waiter', type: 'MIN', params: { count: 2 }, mandatory: true, active: true },
  { id: 3, locationId: 1, shiftCode: 'morning', days: null, roleCode: 'checker', type: 'FIXED', params: { count: 1 }, mandatory: true, active: true },
  { id: 4, locationId: 1, shiftCode: 'morning', days: null, roleCode: 'barista', type: 'FIXED', params: { count: 1 }, mandatory: true, active: true },
  { id: 5, locationId: null, shiftCode: null, days: null, roleCode: 'cook', type: 'STEPS', unit: 'ORDERS_PEAK_HOUR', params: { steps: [{ above: 0, count: 2 }, { above: 15, count: 3 }, { above: 30, count: 4 }] }, active: true },
  { id: 6, locationId: null, shiftCode: null, days: null, roleCode: 'runner', type: 'RATIO', unit: 'DINERS_PEAK_HOUR', params: { per: 30 }, active: true },
  { id: 7, locationId: null, shiftCode: null, days: null, roleCode: 'runner', type: 'STEPS', unit: 'DINERS_PEAK_HOUR', params: { steps: [{ above: 50, count: 2 }] }, active: true },
  { id: 8, locationId: null, shiftCode: null, days: null, roleCode: 'waiter', type: 'PEAK_EXTRA', unit: 'DINERS_PEAK_HOUR', params: { above: 45, count: 1, start: '12:00', end: '15:00' }, active: true },
  { id: 9, locationId: 1, shiftCode: null, days: [4], roleCode: 'waiter', type: 'RATIO', unit: 'DINERS_PER_SHIFT', params: { per: 50 }, active: true },
];
const slot = { locationId: 1, shiftCode: 'morning', weekday: 4, start: '08:00:00', end: '16:00:00' };
const demand = { DINERS_PER_SHIFT: { value: 142, n: 8 }, DINERS_PEAK_HOUR: { value: 52, n: 8 }, ORDERS_PEAK_HOUR: { value: 18, n: 8 } };
t('predictable: Thursday morning example', () => {
  const { lines } = computeSlot(rules, slot, demand, ['cook', 'checker', 'barista', 'runner', 'waiter']);
  const by = (r, peak = false) => lines.find((l) => l.roleCode === r && l.isPeakExtra === peak);
  assert.equal(by('cook').headcount, 3); // 18 > 15
  assert.equal(by('checker').headcount, 1);
  assert.equal(by('barista').headcount, 1);
  assert.equal(by('runner').headcount, 2); // max(ceil(52/30)=2, steps 52>50 → 2)
  assert.equal(by('waiter').headcount, 3); // the location+Thursday rule (per 50) wins: ceil(142/50) = 3
  assert.deepEqual(by('waiter').explain.rules.map((r) => r.id).sort(), [2, 9]);
  assert.equal(by('waiter', true).headcount, 1); // 52 > 45 → +1 waiter 12:00–15:00
  assert.equal(by('waiter', true).start, '12:00:00');
  assert.equal(by('checker').minRequired, 1);
  // same input, same output
  assert.deepEqual(computeSlot(rules, slot, demand).lines, computeSlot(rules, slot, demand).lines);
});
t('unknown demand → minimum only, never 0 staff; no rule → cannot compute', () => {
  const { lines, warnings } = computeSlot(rules, { ...slot, weekday: 1 }, {});
  assert.equal(lines.find((l) => l.roleCode === 'waiter').headcount, 2);
  assert.ok(lines.find((l) => l.roleCode === 'waiter').explain.notes.some((x) => x.code === 'MIN_ONLY_DEMAND_UNKNOWN'));
  assert.ok(warnings.some((w) => w.code === 'CANNOT_COMPUTE' && w.role === 'cook'));
  assert.ok(!lines.some((l) => l.roleCode === 'cook'));
});
t('rule validation', () => {
  assert.equal(validateRule({ role_code: 'cook', rule_type: 'RATIO', params: { per: 0 }, demand_unit: 'ORDERS_PER_SHIFT' }), 'params.per must be > 0');
  assert.equal(validateRule({ role_code: 'cook', rule_type: 'STEPS', params: { steps: [{ above: 10, count: 2 }] } }), 'this rule type needs a demand unit');
  assert.equal(validateRule({ role_code: 'cook', rule_type: 'FIXED', params: { count: 2 } }), null);
});
t('learned adjustments need repeated, same-direction edits', () => {
  const plans = [1, 2, 3, 4].map((i) => ({ planId: i, weekStart: `2026-09-0${i}`, diffs: [{ weekday: 5, shiftCode: 'evening', roleCode: 'waiter', delta: i === 2 ? 0 : 1 }, { weekday: 1, shiftCode: 'morning', roleCode: 'cook', delta: i % 2 ? 1 : -1 }] }));
  const adj = learnedAdjustments(plans, { minPlans: 3, window: 4 });
  assert.equal(adj['5|evening|waiter'].delta, 1);
  assert.equal(adj['5|evening|waiter'].seen, 3);
  assert.equal(adj['1|morning|cook'], undefined);
});

console.log('replenishment recommender');
const ING = [
  { id: 1, name: 'Tomatoes', unit: 'kg' },
  { id: 2, name: 'Milk', unit: 'l' },
  { id: 3, name: 'Basil', unit: 'unit' },
  { id: 4, name: 'Napkins', unit: 'box' },
];
// sales: dish linked to tomatoes sells 20/day; milk dishes 10/day; complete data
const linked = { 1: 20, 2: 10 };
const linkedSales = (ing, from, to) => {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
  if (!linked[ing]) return { units: null, dishes: 0, days, daysMissing: 0 };
  return { units: linked[ing] * days, dishes: 1, days, daysMissing: 0 };
};
const list = (listId, date, lines, status = 'ORDERED', recommended = null) => ({ listId, date, status, lines, recommended });
const examples = [
  list(5, '2026-10-08', [{ ingredientId: 1, qty: 10 }, { ingredientId: 2, qty: 6 }, { ingredientId: 4, qty: 1 }], 'ORDERED', [1, 2, 3]),
  list(4, '2026-10-04', [{ ingredientId: 1, qty: 8 }, { ingredientId: 2, qty: 6 }], 'ORDERED', [1, 2, 3]),
  list(3, '2026-10-01', [{ ingredientId: 1, qty: 6 }, { ingredientId: 2, qty: 5 }], 'ORDERED', [1, 2, 3]),
  list(2, '2026-09-28', [{ ingredientId: 1, qty: 8 }, { ingredientId: 2, qty: 6 }, { ingredientId: 3, qty: 5 }], 'ORDERED'),
  list(1, '2026-09-24', [{ ingredientId: 1, qty: 8 }, { ingredientId: 2, qty: 6 }]),
];
const S = { minExamplesForRatio: 3, minExamplesForQty: 2 };
t('final lists drive the quantity, with the numbers behind it', () => {
  const res = recommend({ asOf: '2026-10-12', ingredients: ING, examples, linkedSales, shortages: {}, settings: S });
  const tom = res.lines.find((l) => l.ingredientId === 1);
  assert.equal(tom.method, 'SALES_RATIO');
  assert.equal(tom.section, 'SUGGESTED');
  // ratios = qty / (20 × days since the previous order): 10/80=.125, 8/60=.133, 6/60=.1, 8/80=.1;
  // recency weights 1, .84, .71, .59 → weighted median .125 → .125 × (20 × 4 days since 10-08) = 10
  assert.equal(tom.basis.pattern.ratio, 0.125);
  assert.equal(tom.qty, 10);
  assert.equal(tom.basis.ratios.length, 4);
  assert.ok(tom.basis.calc[0].includes('×'));
  assert.equal(tom.basis.examples[0].listId, 5);
});
t('history changes the next recommendation (manager raised quantities)', () => {
  const raised = examples.map((e) => ({ ...e, lines: e.lines.map((l) => (l.ingredientId === 1 ? { ...l, qty: l.qty * 2 } : l)) }));
  const a = recommend({ asOf: '2026-10-12', ingredients: ING, examples, linkedSales, settings: S }).lines.find((l) => l.ingredientId === 1).qty;
  const b = recommend({ asOf: '2026-10-12', ingredients: ING, examples: raised, linkedSales, settings: S }).lines.find((l) => l.ingredientId === 1).qty;
  assert.equal(b, a * 2);
});
t('no supported quantity → line kept for the manager with qty null (nothing invented)', () => {
  const res = recommend({ asOf: '2026-10-12', ingredients: ING, examples, linkedSales, settings: S });
  const napkins = res.lines.find((l) => l.ingredientId === 4); // ordered once
  assert.equal(napkins.section, 'CHECK');
  assert.equal(napkins.qty, null);
  assert.equal(napkins.method, 'NONE');
  assert.ok(napkins.basis.reasons.some((r) => r.code === 'ORDERED_ONCE'));
});
t('an item the manager keeps removing moves to CHECK with the reason', () => {
  // basil: suggested in lists 3,4,5 and removed every time; last ordered 09-28
  const res = recommend({ asOf: '2026-10-12', ingredients: ING, examples, linkedSales, settings: S });
  const basil = res.lines.find((l) => l.ingredientId === 3);
  assert.equal(basil.section, 'CHECK');
  const p = res.patterns.find((x) => x.ingredientId === 3);
  assert.equal(p.removedCount, 3);
});
t('shortage report: included, quantity raised by the visible setting', () => {
  const res = recommend({ asOf: '2026-10-09', ingredients: ING, examples, linkedSales, shortages: { 2: ['2026-10-09'] }, settings: { ...S, shortageBumpPct: 50 } });
  const milk = res.lines.find((l) => l.ingredientId === 2);
  assert.equal(milk.section, 'SUGGESTED');
  assert.ok(milk.basis.reasons.some((r) => r.code === 'SHORTAGE'));
  assert.ok(milk.basis.calc.some((c) => c.includes('+50%')));
});
t('incomplete sales window → falls back to history median and says why', () => {
  const gappy = (ing, from, to) => ({ ...linkedSales(ing, from, to), daysMissing: to === '2026-10-12' ? 2 : 0 });
  const tom = recommend({ asOf: '2026-10-12', ingredients: ING, examples, linkedSales: gappy, settings: S }).lines.find((l) => l.ingredientId === 1);
  assert.equal(tom.method, 'HISTORY_MEDIAN');
  assert.ok(tom.basis.notes.some((x) => x.code === 'SALES_WINDOW_INCOMPLETE'));
});
t('approved-only lists weigh less than ordered ones', () => {
  const ex = [list(2, '2026-10-08', [{ ingredientId: 4, qty: 10 }], 'APPROVED'), list(1, '2026-10-01', [{ ingredientId: 4, qty: 2 }], 'ORDERED')];
  const res = recommend({ asOf: '2026-10-12', ingredients: ING, examples: ex, linkedSales, settings: { ...S, halfLifeLists: 100 } });
  assert.equal(res.patterns.find((p) => p.ingredientId === 4).weightedMedianQty, 2);
});
t('unit conversion for recipe estimates', () => {
  assert.equal(convert(250, 'g', 'kg'), 0.25);
  assert.equal(convert(1, 'kg', 'l'), null);
});

console.log('shift model (learned staffing)');
// two Sundays: morning 40 diners + 10 deliveries, evening 80 diners
const smChecks = [];
for (const d of ['2026-09-06', '2026-09-13']) {
  for (let i = 0; i < 10; i++) smChecks.push({ business_date: d, opened_at: `${d} 12:00:00`, order_type: 1, diners: 4 });
  for (let i = 0; i < 10; i++) smChecks.push({ business_date: d, opened_at: `${d} 13:00:00`, order_type: 2, diners: 0 });
  for (let i = 0; i < 16; i++) smChecks.push({ business_date: d, opened_at: `${d} 19:00:00`, order_type: 1, diners: 5 });
}
smChecks.push({ business_date: '2026-09-13', opened_at: '2026-09-14 00:30:00', order_type: 1, diners: 0 });
t('a check is morning before the split, evening from it and after midnight', () => {
  assert.equal(shiftOfCheck('2026-09-06 16:59:00', '2026-09-06'), 'morning');
  assert.equal(shiftOfCheck('2026-09-06 17:00:00', '2026-09-06'), 'evening');
  assert.equal(shiftOfCheck('2026-09-07 00:30:00', '2026-09-06'), 'evening');
  assert.equal(shiftOfCheck('2026-09-06 16:30:00', '2026-09-06', '16:00'), 'evening');
});
t('profile: average diners and deliveries per weekday and shift', () => {
  const p = shiftProfile(loadByShift(smChecks));
  assert.deepEqual(p.map((x) => [x.weekday, x.shift, x.diners, x.deliveries, x.days]), [[0, 'morning', 40, 10, 2], [0, 'evening', 80, 0, 2]]);
});
t('profile: an EMA puts more weight on recent weeks (dates in any order)', () => {
  const day = (diners, deliveries) => ({ morning: { diners, deliveries, checks: 1 }, evening: { diners: 0, deliveries: 0, checks: 0 } });
  const load = { '2026-09-20': day(40, 4), '2026-09-06': day(10, 0), '2026-09-13': day(20, 2) };
  // span 3 weeks → α = 0.5: 10 → 0.5·20 + 0.5·10 = 15 → 0.5·40 + 0.5·15 = 27.5
  const mo = shiftProfile(load, { emaWeeks: 3 }).find((x) => x.shift === 'morning');
  assert.deepEqual([mo.diners, mo.deliveries, mo.days, mo.openDays], [27.5, 2.5, 3, 3]); // deliveries 0 → 1 → 2.5
  assert.equal(shiftProfile(load).find((x) => x.shift === 'morning').diners, 23.3); // the plain average
});
t('ratios: diners per person per role; kitchen counts deliveries; forecast rounds to the nearest', () => {
  const load = loadByShift(smChecks);
  const staff = [];
  for (const d of ['2026-09-06', '2026-09-13']) {
    staff.push({ date: d, shift: 'morning', role: 'מלצר', people: 1, hours: 6 }, { date: d, shift: 'evening', role: 'מלצר', people: 2, hours: 12 });
    staff.push({ date: d, shift: 'morning', role: 'פס קר', people: 1, hours: 7 });
  }
  const r = learnRatios(load, staff, { isKitchen: (x) => x === 'פס קר' });
  const of = (role, shift) => r.find((x) => x.role === role && x.shift === shift);
  assert.equal(of('מלצר', 'morning').perPerson, 40);
  assert.equal(of('מלצר', 'evening').perPerson, 40);
  assert.equal(of('פס קר', 'morning').perPerson, 50); // 40 diners + 10 deliveries
  assert.equal(of('מלצר', 'morning').hoursPerPerson, 6);
  // a busier profile: 100 diners in the evening → 100 / 40 = 2.5 → 3 waiters
  const prof = [{ weekday: 0, shift: 'morning', days: 2, openDays: 2, diners: 30, deliveries: 0 }, { weekday: 0, shift: 'evening', days: 2, openDays: 2, diners: 100, deliveries: 0 }];
  const f = forecastShifts(['2026-10-25'], prof, r);
  const ev = f.find((x) => x.shift === 'evening');
  assert.equal(ev.roles.find((x) => x.role === 'מלצר').people, 3);
  // morning: 30 / 40 = 0.75 → 1 waiter; 30 / 50 = 0.6 → 1 cook (present every Sunday anyway)
  const mo = f.find((x) => x.shift === 'morning');
  assert.deepEqual(mo.roles.map((x) => [x.role, x.people]), [['מלצר', 1], ['פס קר', 1]]);
});
t('ratios: a shift without clock data is not used; a rare role gets no minimum of 1', () => {
  const load = loadByShift(smChecks);
  const staff = [
    { date: '2026-09-06', shift: 'evening', role: 'ראנר', people: 1, hours: 4 },
    { date: '2026-09-06', shift: 'evening', role: 'מלצר', people: 2, hours: 12 },
    { date: '2026-09-13', shift: 'evening', role: 'מלצר', people: 2, hours: 12 },
  ];
  const r = learnRatios(load, staff);
  const runner = r.find((x) => x.role === 'ראנר');
  assert.equal(runner.presence[0], 0.5);
  const prof = [{ weekday: 0, shift: 'evening', days: 2, openDays: 2, diners: 20, deliveries: 0 }];
  const ev = forecastShifts(['2026-10-25'], prof, r, { minPresence: 0.6 })[0];
  assert.equal(ev.roles.find((x) => x.role === 'ראנר'), undefined); // 20 / 80 rounds to 0 and it is rare
  assert.equal(ev.roles.find((x) => x.role === 'מלצר').people, 1); // 20 / 40 = 0.5 → 1
  // a busy shift: 60 / 80 rounds to 1, but the runner worked only half of the Sundays → still not needed
  const busy = forecastShifts(['2026-10-25'], [{ ...prof[0], diners: 60 }], r, { minPresence: 0.6 })[0];
  assert.equal(busy.roles.find((x) => x.role === 'ראנר'), undefined);
  assert.equal(busy.roles.find((x) => x.role === 'מלצר').people, 2); // 60 / 40 = 1.5 → 2
});

t('ratios: learned per weekday when the role worked enough of them (a busy Friday is not a quiet Monday)', () => {
  // 3 Mondays: 20 diners, 1 waiter; 3 Fridays: 120 diners, 3 waiters (40 each); 2 Tuesdays: 30 diners, 1 waiter
  const load = {};
  const staff = [];
  const add = (date, diners, people) => {
    load[date] = { morning: { diners: 0, deliveries: 0, checks: 0 }, evening: { diners, deliveries: 0, checks: 1 } };
    staff.push({ date, shift: 'evening', role: 'מלצר', people, hours: 6 * people });
  };
  ['2026-09-07', '2026-09-14', '2026-09-21'].forEach((d) => add(d, 20, 1));
  ['2026-09-11', '2026-09-18', '2026-09-25'].forEach((d) => add(d, 120, 3));
  ['2026-09-08', '2026-09-15'].forEach((d) => add(d, 30, 1));
  const r = learnRatios(load, staff);
  const w = r.find((x) => x.role === 'מלצר');
  assert.equal(w.perPerson, 34.3); // all days: 480 diners / 14 people
  assert.deepEqual(w.perPersonWd, { 1: 20, 5: 40 }); // Tuesday: only 2 shifts → no own ratio
  const prof = [1, 2, 5].map((wd, i) => ({ weekday: wd, shift: 'evening', days: 3, openDays: 3, diners: [20, 30, 120][i], deliveries: 0 }));
  const f = forecastShifts(['2026-10-26', '2026-10-27', '2026-10-30'], prof, r);
  assert.deepEqual(f.map((x) => [x.weekday, x.roles[0].people, x.roles[0].perPerson]), [
    [1, 1, 20],
    [2, 1, 34.3], // 30 / 34.3 → 1, from the all-days ratio
    [5, 3, 40], // 120 / 40; the all-days ratio would say 120 / 34.3 → 4
  ]);
});

t('actual: diners per person per past shift, needed by the learned ratio, and a summary per role', () => {
  // 4 Friday evenings: 120 diners + 10 deliveries; waiters 3, 3, 3, 5; one cook each time
  const load = {};
  const staff = [];
  ['2026-09-04', '2026-09-11', '2026-09-18', '2026-09-25'].forEach((d, i) => {
    load[d] = { morning: { diners: 0, deliveries: 0, checks: 0 }, evening: { diners: 120, deliveries: 10, checks: 40 } };
    staff.push({ date: d, shift: 'evening', role: 'מלצר', people: i === 3 ? 5 : 3, hours: 18 }, { date: d, shift: 'evening', role: 'טבח', people: 1, hours: 7 });
  });
  const isKitchen = (r) => r === 'טבח';
  const ratios = learnRatios(load, staff, { isKitchen });
  const a = staffingActual(['2026-09-18', '2026-09-25', '2026-09-26'], load, staff, ratios, { isKitchen });
  assert.equal(a.shifts.length, 2); // 09-26 has no data
  const last = a.shifts[1];
  assert.deepEqual(last.roles.map((r) => [r.role, r.people, r.perPerson, r.usualPerPerson, r.needed, r.diff]), [
    ['מלצר', 5, 24, 34.3, 3, 2], // 120 / 5; the ratio is 480 / 14 → 120 / 34.3 → 3
    ['טבח', 1, 130, 130, 1, 0], // a cook counts the deliveries too
  ]);
  assert.equal(last.allRolesPeople, 6);
  const w = a.summary.find((x) => x.role === 'מלצר');
  assert.deepEqual([w.shifts, w.avgPeople, w.perPerson, w.minPerPerson, w.maxPerPerson, w.shiftsOver, w.shiftsUnder], [2, 4, 30, 24, 40, 1, 0]);
});

t('table totals: the total row is recalculated from the rows, missing numbers are 0, rates / dates / % are not summed', () => {
  const a = ['שעות:', '| עובד | תאריך | שעות | שכר לשעה ₪ | עלות ₪ | אחוז |', '|---|---|---|---|---|---|', '| דנה | 18.10 | 12.5 | 40 | 1,200 | 10% |', '| יוסי | 19.10 | — | 45 | 2,350.5 | 20% |', '| רון | 20.10 | 7 | 38 |  | 5% |', '| סה"כ | — | 99 | — | 9,999 | 35% |'].join('\n');
  const out = fillTotals(a);
  assert.deepEqual(out.totals, [19.5, 3550.5]);
  const rows = splitAnswer(out.text)[1].rows;
  assert.deepEqual(rows[1], ['יוסי', '19.10', '0', '45', '2,350.5', '20%']);
  assert.deepEqual(rows[3], ['סה"כ', '—', '19.5', '—', '3,550.5', '35%']);
  // no total row, or two total rows: only the missing numbers become 0
  assert.equal(fillTotals('| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |').text, '| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |');
  assert.deepEqual(fillTotals('| a | b |\n|---|---|\n| Total | 5 |\n| x | 1 |\n| Total | 9 |').totals, []);
  assert.deepEqual(fillTotals('| שבוע | ₪ |\n|---|---|\n| 1 | 1,000 |\n| 2 | -250 |\n| סה״כ | 0 |').totals, [750]);
  // a total column (last header "סה"כ") is summed per row; a broken number in a total cell is fixed too
  const c = fillTotals('| מקור | רעננה | רמת החיל | סה"כ |\n|---|---|---|---|\n| אשראי | 448,341 | 344,730 | 793,000 |\n| מזומן | 6,784 | -17,196 | |\n| **סה"כ** | **455,125** | **327,534** | **1,964,79** |');
  const cr = splitAnswer(c.text)[0].rows;
  assert.deepEqual(cr[0], ['אשראי', '448,341', '344,730', '793,071']);
  assert.deepEqual(cr[1], ['מזומן', '6,784', '-17,196', '-10,412']);
  // an identifier column (employee / cheque number, reference, code): a missing one stays "—", nothing is summed (owner 2026-12-03)
  const e = fillTotals(['| עובד | מס\' עובד במיכפל | שעות |', '|---|---|---|', '| דנה | 1163 | 10 |', '| יוסי | — | 5 |', '| רון |  | 7 |', '| סה"כ | — | 0 |'].join('\n'));
  const er = splitAnswer(e.text)[0].rows;
  assert.deepEqual(er[1], ['יוסי', '—', '5']);
  assert.deepEqual(er[2], ['רון', '', '7']);
  assert.deepEqual(er[3], ['סה"כ', '—', '22']);
  assert.deepEqual(e.totals, [22]);
  const f = fillTotals('| ספק | מס\' שיק | סכום |\n|---|---|---|\n| א | 16999 | 100 |\n| ב | — | 50 |\n| סה"כ | 0 | 0 |');
  assert.deepEqual(splitAnswer(f.text)[0].rows[2], ['סה"כ', '0', '150']);
  assert.deepEqual(cr[2], ['סה"כ', '455,125', '327,534', '782,659']);
});
t('money is cut down to whole shekels; %, hours and counts keep their decimals', () => {
  assert.equal(floorMoney('הכנסות 13,878.4 ₪, ₪ 1,234.99, טיפים 5.6%, 3.5 שעות'), 'הכנסות 13,878 ₪, ₪ 1,234, טיפים 5.6%, 3.5 שעות');
  const a = floorMoney('| עובד | שעות | עלות ₪ | אחוז | הכנסות | סועדים |\n|---|---|---|---|---|---|\n| דנה | 12.5 | 2,350.5 | 10.5% | -17.6 | 3.5 |');
  assert.deepEqual(splitAnswer(a)[0].rows[0], ['דנה', '12.5', '2,350', '10.5%', '-17', '3.5']);
});
t('answer tables: a pipe table becomes a table block between the text; numbers are read for Excel', () => {
  const b = splitAnswer('שלום\n\n| שבוע | אשראי | שינוי |\n|---|---:|---|\n| 18.10–24.10 | 221,776 ₪ | -3.6% |\n| 11.10–17.10 | **256,062** |\n\nסוף\n| not | a table |');
  assert.deepEqual(b.map((x) => x.type), ['text', 'table', 'text']);
  assert.deepEqual(b[1].header, ['שבוע', 'אשראי', 'שינוי']);
  assert.deepEqual(b[1].rows, [['18.10–24.10', '221,776 ₪', '-3.6%'], ['11.10–17.10', '256,062', '']]); // ** removed, short row filled
  assert.equal(b[2].text, 'סוף\n| not | a table |'); // no separator line → text
  assert.deepEqual(cellNumber('221,776 ₪'), { value: 221776, percent: false, money: true });
  assert.deepEqual(cellNumber('-3.6%'), { value: -3.6, percent: true, money: false });
  assert.equal(cellNumber('(1,200)').value, -1200);
  assert.equal(cellNumber('18.10–24.10'), null);
  assert.equal(cellNumber('1,23'), null);
});

// ---- the income for VAT (owner 2026-12-26): cards + 80% of חבר + cash from Beecomm, Wolt from the archive, the customers from the books
t('vatRules: a Beecomm month — the card brands apart, 80% of both PRIVATE LABEL BRAND brands, the cash; the rest ignored and listed', () => {
  const rows = [
    { type: 1, typeName: 'אשראי', brand: null, charges: 1500, refunded: 200 }, // the type total: skipped (the brands are inside it)
    { type: 1, brand: 'VISA', charges: 500, refunded: 0 },
    { type: 1, brand: 'MASTERCARD', charges: 300, refunded: 100 },
    { type: 1, brand: 'AMEX', charges: 100, refunded: 0 },
    { type: 1, brand: 'PRIVATE LABEL BRAND - חבר', charges: 300, refunded: 0 },
    { type: 1, brand: 'PRIVATE LABEL BRAND', charges: 100, refunded: 0 },
    { type: 1, brand: 'אשראי - MISHLOHA', charges: 50, refunded: 0 },
    { type: 2, typeName: 'מזומן', brand: null, charges: 400, refunded: 10 },
    { type: 4, typeName: 'וולט', brand: null, charges: 600, refunded: 0 },
    { type: 4, typeName: 'וולט', brand: 'WOLT', charges: 600, refunded: 0 }, // a brand row of another type: inside its total
    { type: 5, typeName: 'הקפה', brand: null, charges: 250, refunded: 50 },
    { type: 24, typeName: 'מולטיפס', brand: null, charges: 100, refunded: 0 },
  ];
  const b = beecommLine(rows.reduce(addRow, blankSums()));
  assert.equal(b.creditCards, 800); // 500 + 200 + 100
  assert.deepEqual(b.brands, [{ brand: 'VISA', amount: 500 }, { brand: 'MASTERCARD', amount: 200 }, { brand: 'AMEX', amount: 100 }]);
  assert.equal(b.hever, 400);
  assert.equal(b.heverCounted, 320);
  assert.equal(b.heverDeduction, 80);
  assert.equal(b.cash, 390);
  assert.equal(b.beecommIncome, 1510);
  assert.deepEqual(b.ignored, [{ name: 'וולט', amount: 600 }, { name: 'הקפה', amount: 200 }, { name: 'מולטיפס', amount: 100 }, { name: 'אשראי - MISHLOHA', amount: 50 }]);
  assert.equal(isCash({ type: 9, typeName: 'מזומן', brand: null }), true);
  assert.equal(isWoltName('הכנסות וולט- גויה רעננה'), true);
  assert.equal(isWoltName("הכנסות מולט- ג'ויה רמת החייל"), true);
  assert.equal(isWoltName('רושמת רעננה'), false);
});
t('vatRules: the income line — every part with VAT, the VAT 18/118 inside the total; the customers grouped, biggest first', () => {
  const l = incomeLine({ creditCards: 800, heverCounted: 320, cash: 390, wolt: 1180, customers: 236 });
  assert.equal(l.total, 2926);
  assert.equal(l.vat, Math.round(((2926 * 18) / 118) * 100) / 100);
  assert.equal(Math.round((l.beforeVat + l.vat) * 100) / 100, 2926);
  const g = groupByCustomer([
    { accountKey: '200013', customerName: 'סודקסו', date: '2026-11-20', docNumber: '12', type: 'invoice', amount: 100 },
    { accountKey: '200013', customerName: 'סודקסו', date: '2026-11-05', docNumber: '13', type: 'credit', amount: -20 },
    { accountKey: '200041', customerName: "ג'ויה עיר ימים", date: '2026-11-11', docNumber: '14', type: 'invoice', amount: 300 },
  ]);
  assert.deepEqual(g.map((x) => [x.customer, x.count, x.total]), [["ג'ויה עיר ימים", 1, 300], ['סודקסו', 2, 80]]);
  assert.deepEqual(g[1].invoices.map((i) => i.docNumber), ['13', '12']); // by date
  assert.equal(groupByCustomer([{ accountKey: '1', customerName: 'a', date: '2026-11-01', amount: 1 }], { withInvoices: false })[0].invoices, undefined);
  assert.deepEqual(monthKeys('2026-11-15', '2027-01-03'), ['2026-11', '2026-12', '2027-01']);
});
t('vatIncome: the report per company and month — Beecomm + the channels (books first, the archive fills the gaps) + the customers; register apart; a missing source is named', () => {
  const pay = (date, type, brand, charges, typeName = null) => ({ date, type, typeName, brand, inZ: true, charges, refunded: 0 });
  const locations = [
    { locationId: '1', name: 'רעננה', companyKey: 'pastaLina', company: 'פסטה לינה', active: true, available: true, rows: [
      pay('2026-11-03', 1, null, 1000, 'אשראי'), pay('2026-11-03', 1, 'VISA', 600), pay('2026-11-03', 1, 'PRIVATE LABEL BRAND - חבר', 400),
      pay('2026-11-03', 2, null, 100, 'מזומן'), pay('2026-11-03', 4, null, 900, 'וולט'), pay('2026-11-03', 7, null, 300, 'תן ביס'),
      pay('2026-12-01', 1, null, 50, 'אשראי'), pay('2026-12-01', 1, 'VISA', 50), // another month
    ] },
    { locationId: '2', name: 'ראש פינה', companyKey: 'pastaLina', company: 'פסטה לינה', active: true, available: false, reason: 'not loaded' },
    { locationId: '3', name: 'איטליה', companyKey: 'eatalia', company: 'פרימיום איטליה', active: true, available: true, rows: [pay('2026-11-10', 2, null, 70, 'מזומן')] },
  ];
  // the books: Wolt as invoices on a Wolt customer (one matches the archive by the allocation number, one by number + date + sum,
  // one is in the books only), a register posting, תן ביס nowhere, the other customers
  const books = { companies: [
    { companyKey: 'pastaLina', company: 'פסטה לינה', available: true, count: 7, shown: 7, warnings: [], rows: [
      { date: '2026-11-30', accountKey: '200256', customerName: 'רושמת רעננה', kind: 'register', type: 'invoice', amount: 5000, docNumber: '1' },
      { date: '2026-11-10', accountKey: '200100', customerName: 'Wolt Enterprises Israel', kind: 'customer', type: 'invoice', amount: 500, docNumber: '660301', allocationNumber: '315000001' },
      { date: '2026-11-20', accountKey: '200100', customerName: 'Wolt Enterprises Israel', kind: 'customer', type: 'invoice', amount: 300, docNumber: '302' },
      { date: '2026-11-25', accountKey: '200100', customerName: 'Wolt Enterprises Israel', kind: 'customer', type: 'invoice', amount: 200, docNumber: '660303' },
      { date: '2026-11-12', accountKey: '200013', customerName: 'סודקסו', kind: 'customer', type: 'invoice', amount: 118, docNumber: '3' },
      { date: '2026-11-13', accountKey: '200013', customerName: 'סודקסו', kind: 'customer', type: 'credit', amount: -18, docNumber: '4' },
      { date: '2026-11-20', accountKey: '200041', customerName: 'עיר ימים', kind: 'customer', type: 'invoice', amount: 236, docNumber: '5' },
    ] },
  ], notLoaded: ['פרימיום איטליה'] };
  const archive = { companies: [
    { companyKey: 'pastaLina', available: true, rows: [
      { date: '2026-11-10', number: '660301', total: 500, party: 'Wolt Enterprises Israel Ltd', allocationNumber: '315000001' }, // matched by the allocation number
      { date: '2026-11-20', number: '660302', total: 300, party: 'Wolt Enterprises Israel Ltd' }, // matched by the 3 last digits + date + sum
      { date: '2026-11-30', number: '660304', total: 944, party: 'Wolt Enterprises Israel Ltd', driveUrl: 'u1' }, // missing from the books → added
      { date: '2026-10-31', number: '660290', total: 500, party: 'Wolt Enterprises Israel Ltd' }, // another month
      { date: '2026-11-30', number: '10030', total: 250, party: "תן ביס קו איל בע''מ" }, // תן ביס: nothing in the books → the archive
    ] },
    { companyKey: 'eatalia', available: false, note: 'no folder' },
  ] };
  const companies = [{ key: 'pastaLina', label: 'פסטה לינה' }, { key: 'eatalia', label: 'פרימיום איטליה' }];
  const r = buildVatReport({ from: '2026-11-01', to: '2026-11-30', detail: true, invoices: true, locations, companies, books, archive });
  assert.deepEqual(r.companies.map((c) => c.companyKey), ['pastaLina', 'eatalia']);
  const pl = r.companies[0].months[0];
  assert.equal(pl.month, '2026-11');
  assert.equal(pl.partial, undefined);
  assert.equal(pl.beecomm.creditCards, 600);
  assert.equal(pl.beecomm.heverCounted, 320);
  assert.equal(pl.beecomm.cash, 100);
  assert.deepEqual(pl.beecomm.ignored, [{ name: 'וולט', amount: 900 }, { name: 'תן ביס', amount: 300 }]); // both invoiced: kept out of the income, shown
  assert.deepEqual(pl.beecomm.locations.map((l) => [l.name, l.daysWithData]), [['רעננה', 1]]);
  assert.deepEqual(pl.beecomm.missing, [{ locationId: '2', name: 'ראש פינה', reason: 'not loaded' }]);
  // Wolt: the books' 3 invoices (1,000) + the one archive invoice missing from the books (944)
  assert.deepEqual([pl.wolt.source, pl.wolt.count, pl.wolt.total], ['books+archive', 4, 1944]);
  assert.deepEqual([pl.wolt.books.count, pl.wolt.books.total], [3, 1000]);
  assert.deepEqual([pl.wolt.archive.count, pl.wolt.archive.total, pl.wolt.archive.matched, pl.wolt.archive.missing.count, pl.wolt.archive.missing.total], [3, 1744, 2, 1, 944]); // the October invoice is out
  assert.equal(pl.wolt.archive.missing.invoices[0].number, '660304');
  assert.equal(pl.wolt.archive.invoices.length, 3);
  assert.equal(pl.wolt.books.customers[0].invoices.length, 3);
  assert.deepEqual(pl.wolt.beecomm, { name: 'וולט', amount: 900 });
  assert.equal(pl.wolt.deduction, -1044); // Beecomm 900 − the line 1,944
  assert.equal(pl.wolt.deductionPct, -116);
  // תן ביס: nothing in the books, one archive invoice → the archive; Beecomm's 300 shown next to it
  assert.deepEqual([pl.tenbis.source, pl.tenbis.count, pl.tenbis.total], ['archive', 1, 250]);
  assert.deepEqual([pl.tenbis.books.count, pl.tenbis.archive.missing.count], [0, 1]);
  assert.deepEqual([pl.tenbis.beecomm.amount, pl.tenbis.deduction], [300, 50]);
  assert.deepEqual([pl.books.customersCount, pl.books.customersTotal], [3, 336]);
  assert.deepEqual(pl.books.customers.map((c) => [c.customer, c.count, c.total]), [['עיר ימים', 1, 236], ['סודקסו', 2, 100]]);
  assert.equal(pl.books.customers[1].invoices.length, 2);
  assert.deepEqual([pl.books.register.count, pl.books.register.total], [1, 5000]);
  assert.equal(pl.books.woltInBooks, undefined); // the Wolt rows are in the Wolt line now
  assert.deepEqual(pl.income, incomeLine({ creditCards: 600, heverCounted: 320, cash: 100, wolt: 1944, tenbis: 250, customers: 336 }));
  assert.equal(pl.income.total, 3550);
  assert.equal(pl.incomplete, undefined);
  // the other company: Beecomm answers, the books and the archive do not; תן ביס has no Beecomm payments either → 0
  const ea = r.companies[1].months[0];
  assert.equal(ea.beecomm.cash, 70);
  assert.match(ea.books.note, /no finance data/);
  assert.equal(ea.archive.available, false);
  assert.deepEqual([ea.wolt.available, ea.wolt.source, ea.wolt.total], [false, 'none', 0]);
  assert.deepEqual([ea.tenbis.source, ea.tenbis.total], ['none', 0]);
  assert.deepEqual(ea.incomplete, ['books', 'archive']);
  assert.equal(r.total[0].income.total, 3550 + 70);
  assert.equal(r.total[0].income.tenbis, 250);
  assert.equal(r.sources.archive.includes('Drive'), true);
  // the books post Wolt as monthly summary postings (the register-group income accounts), twice (the November 2026 doubling):
  // the repeats are counted once and named; the archive invoices cannot be matched one by one → the archive's part above the books is
  // added by totals (owner 2026-12-27: the archive must be summed), the gap is shown
  const summaryBooks = { companies: [{ companyKey: 'pastaLina', company: 'פסטה לינה', available: true, count: 4, shown: 4, warnings: [], rows: [
    { date: '2026-11-30', accountKey: '200256', customerName: 'רושמת רעננה', kind: 'register', type: 'invoice', amount: 5000, docNumber: '1' },
    { date: '2026-11-30', accountKey: '200257', customerName: 'הכנסות וולט- גויה רעננה', kind: 'register', type: 'invoice', amount: 950, docNumber: '8', description: 'הכנסות וולט 11.2026 רעננה' },
    { date: '2026-11-30', accountKey: '200257', customerName: 'הכנסות וולט- גויה רעננה', kind: 'register', type: 'invoice', amount: 950, docNumber: '0', description: 'הכנסות וולט 11.2026 רעננה' },
    { date: '2026-11-30', accountKey: '200259', customerName: "הכנסות ג'ויה ראש פינה", kind: 'register', type: 'invoice', amount: 50, docNumber: '7', description: 'הכנסות וולט 11.2026 ראש פינה' },
  ] }], notLoaded: [] };
  const sm = buildVatReport({ from: '2026-11-01', to: '2026-11-30', locations, companies: companies.slice(0, 1), books: summaryBooks, archive }).companies[0].months[0];
  assert.deepEqual([sm.wolt.source, sm.wolt.count, sm.wolt.total], ['books+archive', 2, 1744]);
  assert.equal(sm.wolt.books.summaryPostings, true);
  assert.deepEqual([sm.wolt.books.repeats.count, sm.wolt.books.repeats.total], [1, 950]);
  assert.deepEqual([sm.wolt.archive.count, sm.wolt.archive.total, sm.wolt.archive.matched, sm.wolt.archive.missing.count, sm.wolt.archive.missing.total, sm.wolt.archive.missing.byTotals], [3, 1744, 0, null, 744, true]);
  assert.match(sm.wolt.archive.note, /monthly summary.*1744 − 1000 = 744/);
  assert.match(sm.wolt.note, /difference \(744\) is added/);
  assert.equal(sm.wolt.gapArchiveMinusBooks, 744);
  assert.equal(sm.income.wolt, 1744);
  // the archive below the books' summary adds nothing
  const smallArchive = { companies: [{ companyKey: 'pastaLina', available: true, rows: archive.companies[0].rows.filter((x) => x.total <= 800) }] };
  const sm2 = buildVatReport({ from: '2026-11-01', to: '2026-11-30', locations, companies: companies.slice(0, 1), books: summaryBooks, archive: smallArchive }).companies[0].months[0];
  assert.equal(sm2.wolt.archive.count >= 1, true);
  assert.deepEqual([sm2.wolt.source, sm2.wolt.total, sm2.wolt.archive.missing.total, sm2.wolt.archive.missing.byTotals], ['books', 1000, 0, true]);
  assert.match(sm2.wolt.archive.note, /not above the books' total/);
  assert.equal(sm2.wolt.gapArchiveMinusBooks < 0, true);
  assert.deepEqual([sm.books.register.count, sm.books.register.total], [1, 5000]);
  // תן ביס with nothing in the books and nothing in the archive → the Beecomm payments stand in, out of the ignored list; Wolt the same → 0
  const empty = { companies: [{ companyKey: 'pastaLina', available: true, rows: [] }] };
  const bm = buildVatReport({ from: '2026-11-01', to: '2026-11-30', locations, companies: companies.slice(0, 1), books: summaryBooks, archive: empty }).companies[0].months[0];
  assert.deepEqual([bm.tenbis.source, bm.tenbis.count, bm.tenbis.total], ['beecomm', null, 300]);
  assert.deepEqual(bm.beecomm.ignored, [{ name: 'וולט', amount: 900 }]); // תן ביס left the ignored list; Wolt (the books have it) stays
  assert.deepEqual([bm.tenbis.beecomm.amount, bm.tenbis.deduction, bm.tenbis.deductionPct], [300, null, null]); // nothing to compare
  const noBooks = { companies: [{ companyKey: 'pastaLina', company: 'פסטה לינה', available: true, count: 0, shown: 0, warnings: [], rows: [] }], notLoaded: [] };
  const zero = buildVatReport({ from: '2026-11-01', to: '2026-11-30', locations, companies: companies.slice(0, 1), books: noBooks, archive: empty }).companies[0].months[0];
  assert.deepEqual([zero.wolt.source, zero.wolt.total, zero.tenbis.source, zero.tenbis.total], ['none', 0, 'beecomm', 300]); // Wolt never falls back to Beecomm
  assert.match(zero.wolt.note, /Beecomm has Wolt payments of 900/);
  assert.equal(zero.income.total, 600 + 320 + 100 + 300);
  // the regular AND the detailed report: one row per customer, no invoice rows (owner: never an invoice table); the rows only with invoices true
  const plain = buildVatReport({ from: '2026-11-01', to: '2026-11-30', detail: true, locations, companies, books, archive });
  assert.equal(plain.detail, true);
  assert.equal(plain.invoices, false);
  assert.equal(plain.companies[0].months[0].books.customers[0].invoices, undefined);
  assert.equal(plain.companies[0].months[0].wolt.archive.invoices, undefined);
  assert.equal(plain.companies[0].months[0].wolt.books.customers, undefined);
  assert.deepEqual([plain.companies[0].months[0].wolt.count, plain.companies[0].months[0].wolt.total], [4, 1944]);
  // two months, the second cut by `to`; a user who may not read the books gets the Beecomm part only (תן ביס from Beecomm, Wolt 0)
  const two = buildVatReport({ from: '2026-11-01', to: '2026-12-15', locations, companies: [], books: null, archive: null });
  assert.deepEqual(two.companies[0].months.map((m) => [m.month, m.partial ?? false, m.beecomm.creditCards]), [['2026-11', false, 600], ['2026-12', true, 50]]);
  assert.match(two.companies[0].months[0].books.note, /chain admin only/);
  assert.deepEqual(two.companies[0].months[0].incomplete, ['books', 'archive']);
  assert.deepEqual([two.companies[0].months[0].wolt.source, two.companies[0].months[0].tenbis.source], ['none', 'beecomm']);
});

t('vatInput: the expenses by group and supplier, the posted input VAT, and the alert for archive invoices not in the books', () => {
  const inv = (date, supplierName, accountKey, amount, expenseGroup, extra = {}) => ({ date, entryDate: date, docNumber: '1', type: amount < 0 ? 'credit' : 'invoice', amount, supplierName, accountKey, expenseGroup, expenseName: 'x', ...extra });
  const companies = [{ key: 'pastaLina', label: 'פסטה לינה' }, { key: 'eatalia', label: 'פרימיום איטליה' }];
  const books = { companies: [{ companyKey: 'pastaLina', available: true, count: 4, shown: 4, rows: [
    inv('2026-11-03', 'אוטו דגים', '500001', 1180, 'קניות'), inv('2026-11-20', 'אוטו דגים', '500001', -180, 'קניות'),
    inv('2026-11-10', 'חשמל', '500002', 590, 'הוצאות כלליות'), inv('2026-12-02', 'חשמל', '500002', 999, 'הוצאות כלליות'),
  ] }], notLoaded: ['פרימיום איטליה'] };
  const tracking = { companies: [{ companyKey: 'pastaLina', available: true, summary: { drive: 3 }, page: '/invoices/tracking?company=pastaLina',
    driveOnly: [{ date: '2026-11-15', number: '777', party: 'ירקות השדה', total: 350, driveFileId: 'f1', links: { open: '/api/joya/invoices/file/f1' } }, { date: '2026-10-30', number: '5', party: 'old', total: 10 }],
    booksOnly: [{ date: '2026-11-10', total: 590 }] }] };
  const vat = { companies: [{ companyKey: 'pastaLina', available: true, months: [{ month: '2026-11', inputVat: 240.5, salesVat: 0 }] }] };
  const duplicates = { companies: [{ companyKey: 'pastaLina', available: true, rows: [
    { partyName: 'אוטו דגים', docNumber: '72146', amount: 1180, count: 2, dates: ['2026-11-30', '2026-11-30'], extra: 1180 },
    { partyName: 'ישן', docNumber: '1', amount: 5, count: 3, dates: ['2026-10-02', '2026-10-02', '2026-10-03'], extra: 10 }, // another month
  ] }] };
  const r = buildVatInput({ from: '2026-11-01', to: '2026-11-30', detail: true, companies, books, tracking, vat, duplicates });
  assert.equal(r.alert, true);
  assert.equal(r.duplicatesAlert, true);
  assert.deepEqual([r.companies[0].months[0].duplicates.documents, r.companies[0].months[0].duplicates.extraEntries, r.companies[0].months[0].duplicates.extraAmount], [1, 1, 1180]);
  assert.equal(r.companies[0].months[0].report.duplicatesExtra, 1180);
  assert.equal(r.companies[1].months[0].duplicates.available, false);
  const m = r.companies[0].months[0];
  assert.equal(m.books.total, 1590); // 1180 − 180 + 590; December is out
  assert.deepEqual(m.books.credits, { count: 1, total: -180 });
  assert.deepEqual(m.books.byGroup.map((g) => [g.group, g.count, g.total]), [['קניות', 2, 1000], ['הוצאות כלליות', 1, 590]]);
  assert.deepEqual(m.books.suppliers.map((g) => [g.supplier, g.count, g.total, g.invoices]), [['אוטו דגים', 2, 1000, undefined], ['חשמל', 1, 590, undefined]]);
  assert.equal(m.vat.inputVat, 240.5);
  assert.deepEqual([m.archive.alert, m.archive.notInBooks.count, m.archive.notInBooks.total], [true, 1, 350]); // the October one is out
  assert.deepEqual(m.archive.notInBooks.rows[0], { date: '2026-11-15', number: '777', supplier: 'ירקות השדה', total: 350, links: { open: '/api/joya/invoices/file/f1' }, driveUrl: null });
  assert.deepEqual(m.archive.booksWithoutFile, { count: 1, total: 590 });
  assert.equal(m.archive.page, '/invoices/tracking?company=pastaLina');
  assert.deepEqual(m.report, { expensesWithVat: 1590, inputVatPosted: 240.5, vatIfAll18: Math.round(((1590 * 18) / 118) * 100) / 100, notInBooks: 350, duplicatesExtra: 1180 });
  assert.equal(m.incomplete, undefined);
  const ea = r.companies[1].months[0];
  assert.deepEqual(ea.incomplete, ['books', 'vat', 'archive']);
  assert.match(ea.books.note, /no finance data/);
  assert.equal(r.total[0].report.expensesWithVat, 1590);
  assert.equal(r.total[0].report.notInBooksCount, 1);
  // regular: no suppliers table; with invoices: the rows under each supplier
  const plain = buildVatInput({ from: '2026-11-01', to: '2026-11-30', companies, books, tracking, vat });
  assert.equal(plain.companies[0].months[0].books.suppliers, undefined);
  const withRows = buildVatInput({ from: '2026-11-01', to: '2026-11-30', invoices: true, companies, books, tracking, vat });
  assert.deepEqual(withRows.companies[0].months[0].books.suppliers[0].invoices.map((i) => i.amount), [1180, -180]);
  // no alert when the archive and the books agree
  const ok = buildVatInput({ from: '2026-11-01', to: '2026-11-30', companies: companies.slice(0, 1), books, tracking: { companies: [{ companyKey: 'pastaLina', available: true, driveOnly: [], booksOnly: [] }] }, vat });
  assert.equal(ok.alert, false);
  assert.equal(ok.duplicatesAlert, false); // the check was not read: no alert, available false
  assert.equal(ok.companies[0].months[0].duplicates.available, false);
  assert.equal(groupRows([], () => 1, () => ({})).length, 0);
});

t('vatStatement: the VAT report = the output (18/118 of the income) minus the posted input VAT, per company and month, with the warnings', () => {
  const income = { period: { from: '2026-11-01', to: '2026-11-30' }, detail: true, companies: [
    { company: 'פסטה לינה', companyKey: 'pastaLina', months: [{ month: '2026-11', income: { total: 1180, vat: 180, beforeVat: 1000 } }] },
    { company: 'איטליה', companyKey: 'eatalia', months: [{ month: '2026-11', income: { total: 236, vat: 36, beforeVat: 200 }, incomplete: ['books'] }] },
  ], total: [{ month: '2026-11', income: { total: 1416, vat: 216, beforeVat: 1200 } }] };
  const input = { alert: true, duplicatesAlert: false, companies: [
    { company: 'פסטה לינה', companyKey: 'pastaLina', months: [{ month: '2026-11', report: { expensesWithVat: 590, inputVatPosted: 80, vatIfAll18: 90 }, archive: { available: true, notInBooks: { count: 2, total: 350 } }, duplicates: { available: true, documents: 0, extraAmount: 0, vatIfAll18OfExtra: 0 } }] },
  ], total: [{ month: '2026-11', report: { expensesWithVat: 590, inputVatPosted: 80, vatIfAll18: 90 } }] };
  const r = buildVatStatement(income, input);
  assert.equal(r.report, 'vat_statement');
  assert.equal(r.detail, true);
  assert.equal(r.alert, true);
  const pl = r.net.companies[0].months[0];
  assert.deepEqual([pl.incomeWithVat, pl.outputVat, pl.expensesWithVat, pl.inputVatPosted, pl.toPay, pl.toPayIfAll18], [1180, 180, 590, 80, 100, 90]);
  assert.deepEqual(pl.alerts.archiveNotInBooks, { count: 2, total: 350 });
  assert.deepEqual(pl.incomplete, []);
  const ea = r.net.companies[1].months[0];
  assert.deepEqual([ea.outputVat, ea.inputVatPosted, ea.toPay], [36, null, null]); // no input side for this company
  assert.deepEqual(ea.incomplete, ['income:books']);
  assert.deepEqual(r.net.total[0], { month: '2026-11', incomeWithVat: 1416, outputVat: 216, expensesWithVat: 590, inputVatPosted: 80, inputVatIfAll18: 90, toPay: 136, toPayIfAll18: 126 });
  assert.equal(r.income, income);
  assert.equal(r.input, input);
  assert.equal(netLine(null, null).toPay, null);
  // several months: every month its own line, none added up (owner 2026-12-26)
  const two = buildVatStatement(
    { companies: [{ company: 'פ', companyKey: 'p', months: [{ month: '2026-10', income: { total: 1180, vat: 180 } }, { month: '2026-11', income: { total: 2360, vat: 360 } }] }], total: [{ month: '2026-10', income: { total: 1180, vat: 180 } }, { month: '2026-11', income: { total: 2360, vat: 360 } }] },
    { companies: [{ company: 'פ', companyKey: 'p', months: [{ month: '2026-10', report: { expensesWithVat: 590, inputVatPosted: 50, vatIfAll18: 90 } }, { month: '2026-11', report: { expensesWithVat: 1180, inputVatPosted: 100, vatIfAll18: 180 } }] }], total: [{ month: '2026-10', report: { expensesWithVat: 590, inputVatPosted: 50, vatIfAll18: 90 } }, { month: '2026-11', report: { expensesWithVat: 1180, inputVatPosted: 100, vatIfAll18: 180 } }] },
  );
  assert.deepEqual(two.net.companies[0].months.map((m) => [m.month, m.toPay]), [['2026-10', 130], ['2026-11', 260]]);
  assert.deepEqual(two.net.total.map((m) => [m.month, m.toPay]), [['2026-10', 130], ['2026-11', 260]]);
});

// ---- file answers (owner 2026-11-09): every row list of the results becomes a sheet tab
t('sheetTabs: row lists become tabs, biggest first; containers, warnings and plain lists are not tabs; nested objects flatten', () => {
  const results = [
    { calc: 'supplier_invoices', params: {}, result: { report: 'supplier_invoices', warnings: [{ code: 'x' }], companies: [{ company: 'פסטה לינה', count: 3, rows: [{ docNumber: 143, date: '2026-01-01', amount: 2152, supplierName: 'מיט', extra: { a: 1 } }, { docNumber: 144, date: '2026-01-02', amount: 10, tags: ['x', 'y'] }] }] } },
    { calc: 'missing_invoices', params: {}, result: { channels: [{ channel: 'drive', companies: [{ company: 'PL', statuses: ['a'], rows: [{ n: 1 }, { n: 2 }, { n: 3 }] }] }], otherChannels: 'x' } },
    { calc: 'failed', error: 'boom' },
  ];
  const tabs = tabsOf(results);
  assert.deepEqual(tabs.map((x) => [x.name, x.rows.length, x.calc]), [['drive · PL', 3, 'missing_invoices'], ['פסטה לינה', 2, 'supplier_invoices']]);
  assert.deepEqual(tabs[1].columns, ['docNumber', 'date', 'amount', 'supplierName', 'extra.a', 'tags']);
  assert.equal(tabs[1].rows[1].tags, 'x; y');
  assert.deepEqual(flattenRow({ a: { b: { c: 1 } }, d: null }), { 'a.b.c': 1, d: null });
  assert.equal(cleanName('a/b:c*[d]?'), 'a b c d');
  assert.equal(cleanName('x'.repeat(40)).length, 31);
  assert.equal(cellDate('2026-11-09').toISOString(), '2026-11-09T00:00:00.000Z');
  assert.equal(cellDate('2026-11-09 10:00:00').toISOString(), '2026-11-09T00:00:00.000Z');
  assert.equal(cellDate('מיט 2'), null);
  assert.equal(cellDate(2026), null);
  // no list at all → a key / value tab, so any data can go into a sheet
  const kv = tabsOf([{ calc: 'x', result: { total: 5, note: 'n', warnings: [{ a: 1 }], sub: { a: 1 } } }]);
  assert.deepEqual(kv.map((t) => [t.name, t.columns, t.rows]), [['x', ['key', 'value'], [{ key: 'total', value: 5 }, { key: 'note', value: 'n' }, { key: 'sub.a', value: 1 }]]]);
});
t('sheetTabs: two lists with the same name get different tab names', () => {
  const tabs = tabsOf([{ calc: 'a', result: { x: { rows: [{ v: 1 }] }, y: { rows: [{ v: 2 }] } } }]);
  assert.deepEqual(tabs.map((x) => x.name), ['a', 'a 2']);
  // a name longer than the 31-character limit: the number is kept inside the limit (2026-11-30: it was cut off, the name
  // never changed and the server looped for ever)
  const long = 'פסטה לינה בע"מ · חשבוניות ספקים לפי חודש';
  const same = tabsOf([{ calc: long, result: { [long]: { rows: [{ v: 1 }] }, [long + ' '] : { rows: [{ v: 2 }] }, z: { [long]: { rows: [{ v: 3 }] } } } }]);
  assert.equal(same.length, 3);
  assert.equal(new Set(same.map((x) => x.name)).size, 3);
  for (const x of same) assert.ok(x.name.length <= 31, x.name);
  assert.ok(same.some((x) => /\b2$/.test(x.name)) && same.some((x) => /\b3$/.test(x.name)), same.map((x) => x.name).join('|'));
});

console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ''}`);

console.log('finance (the books)');
const { dates: finDates, warningsOf } = await import('../src/services/finance.js');
const { mayRun, FINANCE_CALCS, LEGAL_CALCS, AREAS, CALCS, catalogue } = await import('../src/services/ai.js');
t('finance dates: from required, to optional, order checked', () => {
  assert.deepEqual(finDates({ from: '2026-01-01', to: '2026-03-31' }), { from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(finDates({ from: '2026-01-01' }), { from: '2026-01-01' });
  assert.deepEqual(finDates({}, { required: false }), {});
  assert.throws(() => finDates({}), /from must be/);
  assert.throws(() => finDates({ from: '2026-13-01' }), /from must be/);
  assert.throws(() => finDates({ from: '2026-03-01', to: '2026-02-01' }), /after/);
});
t('finance warnings: high first, affects kept only when present', () => {
  const w = warningsOf([{ code: 'not_validated', severity: 'info', message: 'x', affects: [] }, { code: 'no_salary_expense', severity: 'high', message: 'y', affects: ['2026-08'] }]);
  assert.deepEqual(w.map((x) => x.code), ['no_salary_expense', 'not_validated']);
  assert.deepEqual(w[0].affects, ['2026-08']);
  assert.ok(!('affects' in w[1]));
  assert.deepEqual(warningsOf(null), []);
});
t('the legal calcs (the owners\' court cases) are for the chain admin only', () => {
  const admin = { role: 'CHAIN_ADMIN', isAdmin: true };
  const manager = { role: 'LOCATION_MANAGER', isAdmin: false };
  const accountant = { role: 'ACCOUNTANT', isAdmin: false };
  assert.deepEqual([...LEGAL_CALCS].sort(), ['legal_case', 'legal_cases', 'legal_document', 'legal_documents', 'legal_hearings', 'legal_tasks']);
  for (const name of LEGAL_CALCS) {
    assert.ok(CALCS[name] && typeof CALCS[name].run === 'function', `${name} is a calc`);
    assert.equal(mayRun(admin, name), true);
    assert.equal(mayRun(manager, name), false, `${name} not for a manager`);
    assert.equal(mayRun(accountant, name), false, `${name} not for the accountant`);
  }
  assert.equal(AREAS[7], 'LEGAL');
});
t('the books are for the chain admin only; every finance calc is in the catalogue', () => {
  const admin = { role: 'CHAIN_ADMIN', isAdmin: true };
  const manager = { role: 'LOCATION_MANAGER', isAdmin: false };
  const accountant = { role: 'ACCOUNTANT', isAdmin: false };
  assert.equal(FINANCE_CALCS.size, 37); // 2026-12-26: + vat_input, invoice_duplicates, vat_statement; 2026-12-03: + drive_invoices, invoice_tracking; 2026-11-22: + latest_invoices; 2026-11-08: + missing_invoices; 2026-11-09: + supplier_invoices; 2026-11-10: + statement_compare; 2026-11-11: + priority_cheques, cheques_file; 2026-11-16: + cheque_archive
  for (const name of FINANCE_CALCS) {
    assert.ok(CALCS[name] && typeof CALCS[name].run === 'function', `${name} is a calc`);
    assert.equal(mayRun(admin, name), true);
    assert.equal(mayRun(manager, name), false, `${name} not for a manager`);
    assert.equal(mayRun(accountant, name), false, `${name} not for the accountant yet`);
  }
  assert.equal(mayRun(accountant, 'cards_vs_bank'), true);
  assert.equal(mayRun(manager, 'sales_summary'), true);
  const names = catalogue().map((c) => c.name);
  for (const name of FINANCE_CALCS) assert.ok(names.includes(name));
  for (const c of catalogue()) assert.ok(c.about && c.params, `${c.name} documented`);
});
const ta = async (name, fn) => {
  try {
    await fn();
    n++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}\n${e.stack}`);
    process.exitCode = 1;
  }
};
await ta('finance calcs refuse a non-admin before calling Allegro, and check their params', async () => {
  const manager = { role: 'LOCATION_MANAGER', isAdmin: false, locationIds: ['demo-tlv'], payroll: true };
  await assert.rejects(() => CALCS.pnl.run(manager, { from: '2026-01-01' }), /chain admin only/);
  const { aging, accountCard, payrollCheck, journalSearch, cheques } = await import('../src/services/finance.js');
  await assert.rejects(() => aging([], {}), /side must be/);
  await assert.rejects(() => accountCard([], { from: '2026-01-01' }), /account .* or q/);
  await assert.rejects(() => payrollCheck([], { month: '2026-13' }), /month must be/);
  await assert.rejects(() => journalSearch([], {}), /give a period/);
  await assert.rejects(() => cheques([], { state: 'lost' }), /state must be/);
  // the day groups: soonest day first, each day's count and sum, the payee from the account when the cheque has none
  const { chequesByDay } = await import('../src/services/finance.js');
  const days = chequesByDay([
    { reference: 3, payee: 'ג', amount: 100.5, dueDate: '2026-12-01' },
    { reference: 1, payee: 'א', amount: 200, dueDate: '2026-11-15' },
    { reference: 2, payee: null, accountName: 'ב', amount: 0.1, dueDate: '2026-11-15' },
  ]);
  assert.deepEqual(days.map((d) => [d.dueDate, d.count, d.amount]), [['2026-11-15', 2, 200.1], ['2026-12-01', 1, 100.5]]);
  assert.deepEqual(days[0].cheques.map((c) => c.payee), ['א', 'ב']);
  assert.deepEqual(chequesByDay([]), []);
  // the default window of the future cheques: the start of this month → the end of the third month ahead (owner 2026-11-11 / 11-12)
  const { futureChequesRange, balanceSummary, chequeTotals } = await import('../src/services/finance.js');
  assert.deepEqual(futureChequesRange('2026-11-11'), { from: '2026-11-01', to: '2027-02-28' });
  assert.deepEqual(futureChequesRange('2026-11-30'), { from: '2026-11-01', to: '2027-02-28' });
  assert.deepEqual(futureChequesRange('2026-12-15'), { from: '2026-12-01', to: '2027-03-31' });
  assert.deepEqual(futureChequesRange('2027-11-01'), { from: '2027-11-01', to: '2028-02-29' });
  // the bank balance per day (owner 2026-11-12): real (actual) up to the last bank day — carried over a day without bank
  // lines — then expected = running minus the day's unpaid cheques and planned payments; bank days without cheques are days too
  const balances = {
    available: true, last: { date: '2026-11-05', balance: -80000, source: 'hashavshevet' },
    series: [{ date: '2026-11-02', balance: -50000, source: 'bank_file' }, { date: '2026-11-05', balance: -80000, source: 'hashavshevet' }],
  };
  const rowsB = [
    { reference: 1, payee: 'א', amount: 1000, dueDate: '2026-11-03', bankDate: '2026-11-03', source: 'hashavshevet' }, // paid: in the real balance
    { reference: 2, payee: 'ב', amount: 500, dueDate: '2026-11-04', bankDate: null, source: 'priority' }, // not paid, before the last bank day: not deducted
    { reference: 3, payee: 'ג', amount: 2000, dueDate: '2026-11-10', bankDate: null, source: 'hashavshevet' },
    { reference: 4, payee: 'ד', amount: 3000, dueDate: '2026-11-20', bankDate: null, source: 'hashavshevet' },
  ];
  const paymentsB = [{ id: 7, payee: 'שכירות', amount: 10000, date: '2026-11-10', dueTo: null, dueKind: 'DATE' }, { id: 8, payee: 'ארנונה', amount: 100, date: '2026-11-15', dueTo: '2026-11-21', dueKind: 'WEEK' }];
  const byDayB = chequesByDay(rowsB, { balances, payments: paymentsB, today: '2026-11-12' });
  assert.deepEqual(byDayB.map((d) => [d.dueDate, d.count, d.amount, d.paymentsAmount, d.balance?.kind, d.balance?.amount]), [
    ['2026-11-02', 0, 0, 0, 'actual', -50000],
    ['2026-11-03', 1, 1000, 0, 'actual', -50000],
    ['2026-11-04', 1, 500, 0, 'actual', -50000],
    ['2026-11-05', 0, 0, 0, 'actual', -80000],
    ['2026-11-10', 1, 2000, 10000, 'expected', -92000],
    ['2026-11-15', 0, 0, 100, 'expected', -92100],
    ['2026-11-20', 1, 3000, 0, 'expected', -95100],
  ]);
  assert.deepEqual(byDayB[1].cheques[0], { reference: 1, payee: 'א', amount: 1000, paid: true, bankDate: '2026-11-03' });
  assert.deepEqual(byDayB[2].cheques[0], { reference: 2, payee: 'ב', amount: 500, source: 'priority' });
  assert.deepEqual(byDayB[1].balance, { amount: -50000, kind: 'actual', source: 'bank_file', asOf: '2026-11-02' });
  assert.deepEqual(byDayB[5].payments, [{ id: 8, payee: 'ארנונה', amount: 100, window: '2026-11-15–2026-11-21' }]);
  const sumB = balanceSummary(byDayB, balances, { to: '2027-02-28' });
  assert.deepEqual(sumB.lastActual, { date: '2026-11-05', amount: -80000, source: 'hashavshevet', sourceHe: 'חשבשבת' });
  assert.deepEqual([sumB.expectedEnd.date, sumB.expectedEnd.amount, sumB.lowest.date, sumB.lowest.amount], ['2026-11-20', -95100, '2026-11-20', -95100]);
  assert.deepEqual(sumB.notPaidBefore, { count: 1, amount: 500 });
  assert.equal(balanceSummary(chequesByDay(rowsB), { available: false, reason: 'no bank', series: [], last: null }).lastActual, null);
  assert.deepEqual(chequeTotals(rowsB, '2026-11-12'), { window: { count: 4, amount: 6500 }, paid: { count: 1, amount: 1000 }, due: { count: 2, amount: 2500 }, future: { count: 1, amount: 3000 } });
  // the chat's tone markers: 🟢 / 🔴 at the start of a cell → a colour; the number behind it still counts as a number
  const { cellTone, cellNumber } = await import('../lib/answerTables.js');
  assert.deepEqual(cellTone('🔴 **-95,100 ₪**'), { tone: 'bad', text: '**-95,100 ₪**' });
  assert.deepEqual(cellTone('🟢-80,000 ₪'), { tone: 'ok', text: '-80,000 ₪' });
  assert.equal(cellTone('-80,000 ₪'), null);
  assert.deepEqual(cellNumber('🔴 -95,100 ₪'), { value: -95100, percent: false, money: true });
  // the file's tabs: a summary, then a tab per month with a sum row per day and a month total; far years one tab each
  const { chequeTabs, SUMMARY_COLUMNS, chequesWindow } = await import('../src/services/fixedSheets.js');
  assert.deepEqual(chequesWindow({}, '2026-11-11'), { from: '2026-11-01', to: '2027-02-28', defaultRange: true });
  assert.deepEqual(chequesWindow({ from: '2026-12-01', to: '2026-12-31' }, '2026-11-11'), { from: '2026-12-01', to: '2026-12-31', defaultRange: false });
  assert.deepEqual(chequesWindow({ to: '2026-12-31' }, '2026-11-11'), { from: '2026-11-11', to: '2026-12-31', defaultRange: false });
  const tabs = chequeTabs([
    { cheque: 2, payee: 'ב', amount: 200, dueDate: '2026-11-15', state: 'future', source: 'hashavshevet' },
    { cheque: 1, payee: 'א', amount: 100, dueDate: '2026-11-15', state: 'future', source: 'priority' },
    { cheque: 3, payee: 'ג', amount: 50, dueDate: '2026-11-20', state: 'future', source: 'hashavshevet' },
    { cheque: 4, payee: 'ד', amount: 10, dueDate: '2025-06-01', state: 'cleared', source: 'priority' },
    { cheque: 5, payee: 'ה', amount: 1, dueDate: '2029-03-01', state: 'future', source: 'hashavshevet' },
    { cheque: 6, payee: 'ו', amount: 2, dueDate: '2029-07-01', state: 'future', source: 'hashavshevet' },
  ], { today: '2026-11-11' });
  assert.deepEqual(tabs.map((t) => t.name), ['סיכום', '2025-06', '2026-11', '2029']);
  assert.deepEqual(tabs[0].columns, SUMMARY_COLUMNS);
  assert.deepEqual(tabs[0].rows.map((r) => [r['חודש'], r['שיקים'], r['סכום'], r['מזה פריוריטי']]), [['06.2025', 1, 10, 10], ['11.2026', 3, 350, 100], ['2029', 2, 3, 0], ['סה״כ', 6, 363, 110]]);
  const nov = tabs[2].rows;
  assert.deepEqual(nov.map((r) => r["מס' שיק"] ?? r['מוטב']), [1, 2, 'סה״כ 15.11.2026 – 2 שיקים', 3, 'סה״כ 20.11.2026 – 1 שיקים', 'סה״כ 11.2026 – 3 שיקים']);
  assert.deepEqual(nov.filter((r) => r._style).map((r) => [r._style, r['סכום']]), [['total', 300], ['total', 50], ['grand', 350]]);
  assert.equal(nov[0]['מקור'], 'פריוריטי');
  // with byDay (balances + payments): the day's balance on its sum row with a tone, a bank day without cheques, a payment row
  const tabsB = chequeTabs(rowsB.map((x) => ({ ...x, cheque: x.reference, state: x.bankDate ? 'cleared' : 'future' })), { today: '2026-11-12', byDay: byDayB });
  assert.deepEqual(tabsB.map((t) => t.name), ['סיכום', '2026-11']);
  const novB = tabsB[1].rows;
  assert.deepEqual(novB.map((r) => [r["מס' שיק"] ?? r['מוטב'], r['סכום'], r['יתרה'], r._tone ?? null]), [
    ['02.11.2026 – יום בנק ללא שיקים', null, -50000, 'actual'],
    [1, 1000, null, null], ['סה״כ 03.11.2026 – 1 שיקים', 1000, -50000, 'actual'],
    [2, 500, null, null], ['סה״כ 04.11.2026 – 1 שיקים', 500, -50000, 'actual'],
    ['05.11.2026 – יום בנק ללא שיקים', null, -80000, 'actual'],
    [3, 2000, null, null], ['העברה', 10000, null, null], ['סה״כ 10.11.2026 – 1 שיקים + 1 תשלומים', 12000, -92000, 'expected'],
    ['העברה', 100, null, null], ['סה״כ 15.11.2026 – 1 תשלומים', 100, -92100, 'expected'],
    [4, 3000, null, null], ['סה״כ 20.11.2026 – 1 שיקים', 3000, -95100, 'expected'],
    ['סה״כ 11.2026 – 4 שיקים + תשלומים', 16600, -95100, 'expected'],
  ]);
  assert.deepEqual(novB.find((r) => r["מס' שיק"] === 'העברה' && r['סכום'] === 100)['פרטים'], 'שבוע 2026-11-15–2026-11-21');
  assert.deepEqual(tabsB[0].rows.map((r) => [r['חודש'], r['שיקים'], r['סכום'], r['תשלומים מתוכננים'], r['יתרה בסוף החודש'], r._tone ?? null]), [['11.2026', 4, 6500, 10100, -95100, 'expected'], ['סה״כ', 4, 6500, 10100, null, null]]);
  // the fixed cheques sheet: Hebrew columns in the sheet's order, labels for source and state, empty withholding left blank
  const { chequeRowHe, CHEQUE_COLUMNS, FIXED_SHEETS } = await import('../src/services/fixedSheets.js');
  const he = chequeRowHe({ cheque: 10337, payee: 'שיווק', amount: 14389, dueDate: '2025-07-03', issueDate: '2025-06-03', state: 'cleared', bankDate: '2025-07-04', source: 'both', account: '500076', accountName: 'שיווק בע"מ', supplierAccount: '200076', priorityPayment: 'CH25000351', grossAmount: 14389, withholding: 0, invoices: '9473, 9100', details: null });
  assert.deepEqual(Object.keys(he), CHEQUE_COLUMNS);
  assert.deepEqual([he['מצב'], he['מקור'], he['ניכוי מס'], he['נפרע בבנק'], he['חשבוניות']], ['נפרע', 'חשבשבת + פריוריטי', null, '2025-07-04', '9473, 9100']);
  assert.equal(chequeRowHe({ state: 'future', source: 'priority', withholding: 88.5 })['ניכוי מס'], 88.5);
  assert.ok(FIXED_SHEETS.cheques.name.includes('Joya'));
  // with no companies nothing is read: an empty, well-formed result
  const empty = await cheques([], { state: 'future' });
  assert.deepEqual([empty.report, empty.companies], ['cheques', []]);
});

console.log(`\n${n} checks passed`);
