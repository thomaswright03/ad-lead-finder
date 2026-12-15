// "Signed up on the phone" (Thomas, 2026-12-15): which sample they picked, and which samples an order is bought from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessPick, samplesFor } from '../lib/phoneSignup.js';

const sent = {
  direction: 'out',
  body: 'Hey, I made this flyer for you. Which of the 3 do you like best?',
  pictures: ['https://app/api/sample/a', 'https://app/api/sample/b', 'https://app/api/sample/c'],
};
const said = (body) => ({ direction: 'in', body });

test('their pick is read from their replies after the samples went out', () => {
  assert.equal(guessPick([sent, said('I like the second one')]), 2);
  assert.equal(guessPick([sent, said('#3 for sure')]), 3);
  assert.equal(guessPick([sent, said('the middle')]), 2);
  assert.equal(guessPick([sent, said('1')]), 1);
  assert.equal(guessPick([sent, said('One')]), 1);
  assert.equal(guessPick([sent, said("Yes that's right. The first one")]), 1);
  // The newest reply that names one wins; one that names two says nothing.
  assert.equal(guessPick([sent, said('first one'), said('actually the last one')]), 3);
  assert.equal(guessPick([sent, said('1 or 2, not sure')]), null);
  // Numbers and prices are not picks.
  assert.equal(guessPick([sent, said('call me at 480-555-0134')]), null);
  assert.equal(guessPick([sent, said('I like all three')]), null);
  // Nothing before the samples counts, and no samples means no pick.
  assert.equal(guessPick([said('the second'), sent]), null);
  assert.equal(guessPick([said('the second')]), null);
});

test('an order from samples is one Animated flyer or all three', () => {
  assert.deepEqual(samplesFor({ package: 'animated', sample: '2', kept: [1, 2, 3] }), { samples: [2] });
  assert.deepEqual(samplesFor({ package: 'animated-3', sample: '2', kept: [1, 2, 3] }), { samples: [1, 2, 3] });
  assert.deepEqual(samplesFor({ package: 'quality', sample: 'none', kept: [1, 2, 3] }), { samples: [] });
  assert.ok(samplesFor({ package: 'quality', sample: '1', kept: [1, 2, 3] }).error);
  assert.ok(samplesFor({ package: 'animated', sample: '2', kept: [1, 3] }).error);
  assert.ok(samplesFor({ package: 'animated-3', sample: '1', kept: [1, 2] }).error);
  assert.ok(samplesFor({ package: 'animated', sample: '1', kept: [] }).error);
});
