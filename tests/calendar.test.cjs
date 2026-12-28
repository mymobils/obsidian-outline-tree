const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const path = require('node:path');
const vm = require('node:vm');

// Bundle the real date helpers; the Obsidian moment import is not used by these tests.
const result = buildSync({
  entryPoints: [path.resolve(__dirname, '../src/calendar.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['obsidian'],
  write: false,
});
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){\n' + result.outputFiles[0].text + '\n})')(
  name => { assert.equal(name, 'obsidian'); return { moment: () => { throw Error('Unexpected moment call'); } }; },
  mod, mod.exports
);
const { dayKey, dateFromDayKey, addCalendarDays, isoWeek, monthGridWeeks, dayInWeek, parseDateProp } = mod.exports;

test('ISO weeks use Monday and the correct week-year', () => {
  for (const [key, year, number] of [
    ['2019-12-30', 2020, 1],
    ['2021-01-03', 2020, 53],
    ['2021-01-04', 2021, 1],
    ['2026-12-28', 2026, 53],
    ['2027-01-03', 2026, 53],
    ['2027-01-04', 2027, 1],
  ]) assert.deepEqual(isoWeek(dateFromDayKey(key)), { year, number }, key);
});

test('month grid uses only the intersecting four to six complete weeks', () => {
  for (const [year, month, rows] of [[2021,2,4],[2026,12,5],[2026,8,6]]) {
    const weeks = monthGridWeeks(year, month);
    assert.equal(weeks.length, rows);
    for (const week of weeks) {
      assert.equal(week.length, 7);
      assert.equal(week[0].getDay(), 1);
      assert.equal(week[6].getDay(), 0);
    }
    const dates = weeks.flat().filter(d => d.getMonth() === month - 1);
    assert.equal(dates.length, new Date(year, month, 0).getDate());
    assert.equal(new Set(dates.map(dayKey)).size, dates.length);
  }
});

test('week selection includes both adjacent months and excludes other days', () => {
  const monday = '2026-12-28';
  assert.equal(dayInWeek('2026-12-27', monday), false);
  assert.equal(dayInWeek(monday, monday), true);
  assert.equal(dayInWeek('2027-01-01', monday), true);
  assert.equal(dayInWeek('2027-01-03', monday), true);
  assert.equal(dayInWeek('2027-01-04', monday), false);
});

test('calendar days stay continuous across DST weekends', () => {
  for (const [start, end] of [['2026-03-07','2026-03-09'],['2026-10-24','2026-10-26'],['2026-11-01','2026-11-03']])
    assert.equal(dayKey(addCalendarDays(dateFromDayKey(start),2)), end);
});

test('invalid dates are rejected and valid leap or month-only dates remain', () => {
  assert.equal(parseDateProp('2026-02-31'), null);
  assert.equal(parseDateProp('2025-02-29'), null);
  assert.equal(parseDateProp('2024-02-29').d, 29);
  assert.equal(parseDateProp('2026-12').d, null);
});
