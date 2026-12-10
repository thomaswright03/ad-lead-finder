import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goalProgress, readGoal } from '../lib/goalRules.js';

test('a daily call goal is a whole number from 1 to 500', () => {
  assert.deepEqual(readGoal('30'), { goal: 30 });
  assert.deepEqual(readGoal(' 500 '), { goal: 500 });
  for (const bad of ['', '0', '501', '-5', '12.5', 'thirty', '99999', null]) assert.ok('error' in readGoal(bad), String(bad));
});

test('progress toward the goal: share, calls left and plain words', () => {
  assert.equal(goalProgress(0, null).share, 0);
  assert.match(goalProgress(3, null).words, /3 calls logged today/);
  assert.deepEqual(goalProgress(12, 30), { share: 0.4, reached: false, left: 18, words: '18 to go.' });
  assert.equal(goalProgress(29, 30).words, 'One more call to go.');
  assert.equal(goalProgress(30, 30).reached, true);
  assert.equal(goalProgress(30, 30).words, 'Goal reached. Nice work.');
  const over = goalProgress(42, 30);
  assert.equal(over.share, 1);
  assert.match(over.words, /12 more on top/);
});
