import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketOf, changeOf, keysFor, labelOf, mondayOf, niceMax, pointsFor, smoothPath } from '../lib/graphRules.js';

test('weeks start on Monday', () => {
  assert.equal(mondayOf('2026-12-10'), '2026-12-07'); // a Thursday
  assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(mondayOf('2026-12-13'), '2026-12-07'); // Sunday ends the week
  assert.equal(bucketOf('2026-12-10', 'month'), '2026-12');
  assert.equal(bucketOf('2026-12-10', 'year'), '2026');
});

test('each view ends with the point today is in', () => {
  const days = keysFor('day', '2026-12-10', 30);
  assert.equal(days.length, 30);
  assert.equal(days.at(-1), '2026-12-10');
  assert.equal(days[0], '2026-11-11');
  assert.deepEqual(keysFor('month', '2026-02-15', 3), ['2025-12', '2026-01', '2026-02']);
  assert.deepEqual(keysFor('week', '2026-12-10', 2), ['2026-11-30', '2026-12-07']);
  assert.deepEqual(keysFor('year', '2026-12-10', 3), ['2024', '2025', '2026']);
  assert.deepEqual(keysFor('month', '2026-02-15', 2, 1), ['2025-11', '2025-12']);
});

test('days are added up into each view, with the window before for the change', () => {
  const rows = [
    { d: '2026-12-10', calls: 5, sales: 1 },
    { d: '2026-12-08', calls: 3, sales: 0 },
    { d: '2026-12-01', calls: 4, sales: 2 },
    { d: '2026-10-20', calls: 7, sales: 0 },
  ];
  const week = pointsFor(rows, 'week', '2026-12-10');
  assert.equal(week.points.length, 12);
  assert.deepEqual(
    week.points.slice(-2).map((p) => [p.key, p.calls, p.sales]),
    [
      ['2026-11-30', 4, 2],
      ['2026-12-07', 8, 1],
    ],
  );
  assert.equal(week.calls, 19);
  const day = pointsFor(rows, 'day', '2026-12-10');
  assert.deepEqual([day.calls, day.sales], [12, 3]);
  assert.deepEqual(day.before, { calls: 7, sales: 0 });
  const year = pointsFor([{ d: '2020-03-01', calls: 1, sales: 0 }, ...rows], 'year', '2026-12-10');
  assert.equal(year.points[0].key, '2020');
  assert.equal(year.points.length, 7);
});

test('labels', () => {
  assert.equal(labelOf('2026-12-07', 'week').long, 'Week of Dec 7 to Dec 13');
  assert.equal(labelOf('2026-12-28', 'week').long, 'Week of Dec 28 to Jan 3, 2027');
  assert.equal(labelOf('2026-12', 'month').long, 'Dec 2026');
  assert.equal(labelOf('2026-12-10', 'day').long, 'Thu, Dec 10, 2026');
});

test('axis tops are round and hold the highest point', () => {
  assert.deepEqual(niceMax(0), { top: 4, step: 1 });
  assert.deepEqual(niceMax(3), { top: 4, step: 1 });
  assert.deepEqual(niceMax(7), { top: 8, step: 2 });
  assert.deepEqual(niceMax(37), { top: 40, step: 10 });
  assert.deepEqual(niceMax(90), { top: 100, step: 25 });
  assert.deepEqual(niceMax(1, 2), { top: 2, step: 1 });
  assert.deepEqual(niceMax(7, 2), { top: 10, step: 5 });
});

test('change against the window before', () => {
  assert.equal(changeOf(0, 0), null);
  assert.deepEqual(changeOf(5, 0), { dir: 'up', words: 'new' });
  assert.deepEqual(changeOf(15, 10), { dir: 'up', words: '50%' });
  assert.deepEqual(changeOf(5, 10), { dir: 'down', words: '50%' });
});

test('the smooth line never goes below the lowest point', () => {
  const d = smoothPath([
    [0, 100],
    [10, 0],
    [20, 100],
    [30, 100],
  ]);
  const ys = [...d.matchAll(/,(-?[\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...ys) >= 0 && Math.max(...ys) <= 100, d);
});

test('company average is per person who called in that point', () => {
  const team = [
    { d: '2026-12-10', who: 'ann', calls: 10 },
    { d: '2026-12-10', who: 'bo', calls: 20 },
    { d: '2026-12-10', who: null, sales: 3 },
    { d: '2026-12-09', who: 'ann', calls: 5 },
    { d: '2026-12-09', who: null, sales: 1 },
  ];
  const day = pointsFor([], 'day', '2026-12-10', team);
  assert.deepEqual([day.points.at(-1).avgCalls, day.points.at(-1).avgSales], [15, 1.5]);
  assert.deepEqual([day.points.at(-2).avgCalls, day.points.at(-2).avgSales], [5, 1]);
  assert.equal(day.points[0].avgCalls, 0);
  // Over the window: 35 calls and 4 sales between the 2 people who called.
  assert.deepEqual([day.avgCalls, day.avgSales], [17.5, 2]);
  const week = pointsFor([], 'week', '2026-12-10', team);
  assert.deepEqual([week.points.at(-1).avgCalls, week.points.at(-1).avgSales], [17.5, 2]);
});
