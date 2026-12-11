import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockParts, leadsPerClient, PLAN, weekAt } from '../lib/goalsPlan.js';

test('the day picks the week to show', () => {
  assert.deepEqual(weekAt('2026-12-01'), { now: -1, show: 0 });
  assert.deepEqual(weekAt('2026-12-11'), { now: 0, show: 0 });
  assert.deepEqual(weekAt('2026-12-24'), { now: 1, show: 1 });
  // Christmas is in no week: the next one is shown.
  assert.deepEqual(weekAt('2026-12-25'), { now: -1, show: 2 });
  assert.deepEqual(weekAt('2026-12-31'), { now: 2, show: 2 });
  assert.deepEqual(weekAt('2027-01-02'), { now: -1, show: 2 });
});

test('the goals as Thomas gave them', () => {
  assert.deepEqual(
    PLAN.weeks.map((w) => w.leads),
    [700, 1400, 2000],
  );
  assert.equal(leadsPerClient(), 20);
});

test('the clock never goes below zero', () => {
  assert.deepEqual(clockParts(-5), { days: 0, hours: 0, min: 0, sec: 0 });
  assert.deepEqual(clockParts((2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000), { days: 2, hours: 3, min: 4, sec: 5 });
});
