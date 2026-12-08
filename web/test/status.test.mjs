import assert from 'node:assert/strict';
import test from 'node:test';
import { assemble, dueSlot, jobState, nextRun } from '../lib/statusCore.js';
import { hello, shortName } from '../lib/consentWords.js';
import { APPROVED_PRICES } from '../lib/safety.js';
import { PRICE_LIST } from '../lib/prices.js';

const at = (s) => new Date(s);

test('the daily lead run is due at 13:17 UTC and missed 3 hours later', () => {
  const now = at('2026-12-08T17:00:00Z');
  assert.equal(nextRun('daily-leads', now).toISOString(), '2026-12-09T13:17:00.000Z');
  assert.equal(dueSlot('daily-leads', now).toISOString(), '2026-12-08T13:17:00.000Z');
  const yesterday = [{ result: 'success', started_at: at('2026-12-07T13:25:00Z'), finished_at: at('2026-12-07T13:50:00Z') }];
  assert.equal(jobState('daily-leads', yesterday, now).status, 'down');
  assert.match(jobState('daily-leads', yesterday, now).detail, /^Missed/);
  const today = [{ result: 'success', started_at: at('2026-12-08T13:24:00Z'), finished_at: at('2026-12-08T14:10:00Z'), leads: 22, target: 20, detail: 'Saved 22 leads' }];
  assert.equal(jobState('daily-leads', today, now).status, 'ok');
  assert.equal(jobState('daily-leads', [], now).status, 'unknown');
  assert.equal(jobState('daily-leads', [{ ...today[0], result: 'failure' }], now).status, 'down');
});

test('a daily lead run recorded as a success with no lead count is never OK', () => {
  // What a crash that left its step green used to record (runs.py now records it as a failure).
  const now = at('2026-12-08T17:00:00Z');
  const crashed = [{ result: 'success', started_at: at('2026-12-08T13:24:00Z'), finished_at: at('2026-12-08T13:30:00Z'), leads: null, target: null }];
  const s = jobState('daily-leads', crashed, now);
  assert.equal(s.status, 'down');
  assert.match(s.detail, /no lead count/);
  assert.equal(s.last_success, null);
  // A test run limited to a few companies has a count and no target: that is a real success.
  assert.equal(jobState('daily-leads', [{ ...crashed[0], leads: 2, counts: { limit: 5 } }], now).status, 'ok');
});

test('the hourly text bot is only expected 8 AM to 7 PM Phoenix', () => {
  const night = at('2026-12-08T10:00:00Z');   // 3 AM in Phoenix: the last run was at 7:07 PM
  const last = [{ result: 'success', started_at: at('2026-12-08T02:07:00Z'), finished_at: at('2026-12-08T02:08:00Z') }];
  assert.equal(jobState('text-bot', last, night).status, 'ok');
  const midday = at('2026-12-08T19:30:00Z');  // 12:30 PM: runs at 15:07..19:07 UTC should be on record
  assert.equal(jobState('text-bot', last, midday).status, 'down');
});

test('overall is the worst Important status', () => {
  const rows = [
    { tier: 'basic', status: 'down' }, { tier: 'important', status: 'ok' }, { tier: 'important', status: 'warning' }, { tier: 'key', status: 'ok' },
  ];
  const s = assemble('x', rows, at('2026-12-08T12:00:00Z'));
  assert.equal(s.overall, 'warning');
  assert.deepEqual(s.functions.map((f) => f.tier), ['important', 'important', 'key', 'basic']);
  assert.equal(s.checked_at, '2026-12-08T12:00:00.000Z');
});

test('the first text never cuts a business name mid-word', () => {
  const name = 'The Extraordinarily Long Named Residential and Commercial Landscaping Company of Greater Phoenix LLC';
  const short = shortName(name);
  assert.ok(short.length <= 40 && name.startsWith(short) && name[short.length] === ' ');
  assert.equal(hello('Ace Fence LLC'), 'Hey is this Ace Fence or the owner of Ace Fence?');
});

test('the bot may write exactly the prices on the one price list', () => {
  assert.deepEqual([...APPROVED_PRICES].sort(), PRICE_LIST.packages.flatMap((p) => [p.full, p.promo]).sort());
  assert.ok(APPROVED_PRICES.includes(14.99) && APPROVED_PRICES.includes(97.99));
});
