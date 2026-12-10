// Guesses sent at the same instant are counted one after another (security check round 3, issue 2).
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;

test('40 simultaneous wrong tries are limited to 5', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { lockedFor } = await import('../lib/loginLimit.js');
  const ip = `race-${Date.now()}-${Math.random()}`;
  const tries = await Promise.all(Array.from({ length: 40 }, () => lockedFor('app', ip)));
  assert.equal(tries.filter((m) => m === 0).length, 5, 'only five tries are let through');
});
