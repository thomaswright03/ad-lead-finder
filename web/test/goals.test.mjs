import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockParts, leadsPerClient, PLAN, progress, weekAt } from '../lib/goalsPlan.js';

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

test('on track, behind and the daily limit', () => {
  // Day 4 of week one (three days finished): 300 should be in. 320 is on track, 4 days left.
  const on = progress({ day: '2026-12-14', texted: [320, 0, 0], total: 320, clients: 2, cap: 100 });
  assert.equal(on.weeks[0].state, 'on');
  assert.equal(on.weeks[0].perDay, 95);
  assert.equal(on.head.tone, 'good');
  // Week two needs 200 a day: over a limit of 100, so the page says so.
  assert.match(on.capNote, /Dec 18 to 24 needs 200 a day/);
  assert.equal(progress({ day: '2026-12-14', texted: [320, 0, 0], total: 320, clients: 2, cap: 400 }).capNote, '');
  const behind = progress({ day: '2026-12-14', texted: [120, 0, 0], total: 120, clients: 0, cap: 400 });
  assert.equal(behind.weeks[0].state, 'behind');
  assert.equal(behind.weeks[0].perDay, 145);
  assert.equal(behind.head.tone, 'bad');
  // The first day: nothing is expected yet, so nobody is behind at breakfast.
  assert.equal(progress({ day: '2026-12-11', texted: [0, 0, 0], total: 0, clients: 0, cap: 400 }).weeks[0].state, 'on');
  // Finished weeks are hit or missed; Christmas is between weeks.
  const later = progress({ day: '2026-12-25', texted: [700, 900, 0], total: 1600, clients: 40, cap: 400 });
  assert.deepEqual(
    later.weeks.map((w) => w.state),
    ['hit', 'missed', 'next'],
  );
  assert.equal(later.head.tone, 'wait');
});
