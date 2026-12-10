import test from 'node:test';
import assert from 'node:assert/strict';
import { byWorkflow, featureName, monthStartUTC, parseMax, period, roomAgainAt, runMinutes, short } from '../lib/usageRules.js';

// Settings > Usage (Thomas, 2026-12-10): Claude tokens by period, GitHub minutes this month, and
// requests to Meta with a maximum per ROLLING 24 hours (requests, not minutes: his choice).

test('periods default to this month, and token counts read short', () => {
  assert.equal(period('day'), 'day');
  assert.equal(period('all'), 'all');
  assert.equal(period('nonsense'), 'month');
  assert.equal(period(undefined), 'month');
  assert.equal(short(812), '812');
  assert.equal(short(45_300), '45.3K');
  assert.equal(short(1_200_000), '1.2M');
  assert.equal(short(3_000_000), '3M');
  assert.equal(featureName('flyer photo'), 'Flyer photo picking');
  assert.equal(featureName('something new'), 'Something new');
});

test('GitHub minutes: every job rounded up to a whole minute, grouped by workflow', () => {
  const jobs = [
    { started_at: '2026-12-10T10:00:00Z', completed_at: '2026-12-10T10:02:10Z' }, // 2m10s -> 3
    { started_at: '2026-12-10T10:00:00Z', completed_at: '2026-12-10T10:00:05Z' }, // side by side, 5s -> 1
    { started_at: '2026-12-10T10:00:00Z', completed_at: '2026-12-10T10:00:00Z' }, // skipped -> 0
    { started_at: null, completed_at: null }, // never started (spending limit) -> 0
  ];
  assert.equal(runMinutes(jobs), 4);
  assert.deepEqual(
    byWorkflow([
      { workflow: 'CI', minutes: 4 },
      { workflow: 'Daily leads', minutes: 40 },
      { workflow: 'CI', minutes: 3 },
    ]),
    [
      { name: 'Daily leads', minutes: 40, runs: 1 },
      { name: 'CI', minutes: 7, runs: 2 },
    ],
  );
  assert.equal(monthStartUTC(new Date('2026-12-31T23:30:00Z')), '2026-12-01');
});

test('the Meta maximum: blank is no limit, junk is refused', () => {
  assert.equal(parseMax(''), null);
  assert.equal(parseMax('0'), null);
  assert.equal(parseMax(' 1,500 '), 1500);
  assert.equal(parseMax('12abc'), 'bad');
  assert.equal(parseMax('-5'), 'bad');
});

test('the rolling 24 hours: room comes back when enough old requests pass 24 hours old', () => {
  const rows = [
    { at: '2026-12-10T01:00:00Z', n: 600 },
    { at: '2026-12-10T05:00:00Z', n: 300 },
    { at: '2026-12-10T09:00:00Z', n: 200 },
  ];
  assert.equal(roomAgainAt(rows, null), null);
  assert.equal(roomAgainAt(rows, 2000), null); // 1,100 used: room now
  assert.equal(roomAgainAt(rows, 1000)?.toISOString(), '2026-12-11T01:00:00.000Z'); // 600 drop off -> 500 < 1000
  assert.equal(roomAgainAt(rows, 400)?.toISOString(), '2026-12-11T05:00:00.000Z'); // needs 600 and 300 gone
});
