import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAdIds } from '../lib/adIds.js';

test('reads Library IDs from pasted text, links and bare numbers, once each', () => {
  const { ids, foundBy } = parseAdIds('Library ID: 1046087111096518\nhttps://www.facebook.com/ads/library/?id=614629951520879 614629951520879, 480-555-0102');
  assert.deepEqual(ids, ['1046087111096518', '614629951520879']);
  assert.equal(foundBy, '');
});

test('a list may start with the search that showed the ads', () => {
  const { ids, foundBy } = parseAdIds('Gilbert AZ|1046087111096518,785930150720314');
  assert.deepEqual(ids, ['1046087111096518', '785930150720314']);
  assert.equal(foundBy, 'Gilbert AZ');
});
