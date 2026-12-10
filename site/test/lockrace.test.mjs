// Guesses and orders sent at the same instant are counted one after another (security check round 3, issue 2).
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

test('40 simultaneous wrong tries and 40 simultaneous orders are limited to 5 and 10', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { lockedFor, ORDER_MAX, orderTooMany } = await import('../lib/loginLimit.js');
  const ip = `race-${Date.now()}-${Math.random()}`;
  const tries = await Promise.all(Array.from({ length: 40 }, () => lockedFor('orders', ip)));
  assert.equal(tries.filter((m) => m === 0).length, 5, 'only five tries are let through');
  const orders = await Promise.all(Array.from({ length: 40 }, () => orderTooMany(`${ip}-o`)));
  assert.equal(orders.filter((t) => !t).length, ORDER_MAX, 'only ten orders are let through');
});
