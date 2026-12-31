import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leadSource } from '../lib/leadSource.js';

test('every lead is tagged with where it came from (Thomas, 2026-12-14)', () => {
  assert.equal(leadSource({ source: 'craigslist', page_id: 'cl:abc' })?.label, 'Craigslist');
  assert.equal(leadSource({ page_id: 'cl:abc' })?.label, 'Craigslist');
  assert.equal(leadSource({ source: null, page_id: '1234567890' })?.label, 'Facebook');
  assert.equal(leadSource({ source: 'screenshot', page_id: 'shot:1' })?.label, 'Facebook');
  assert.equal(leadSource({ source: 'maps', page_id: 'gm:123' })?.label, 'Google Maps');
  assert.equal(leadSource({ source: 'license', page_id: 'nb:chandler:4805550161' })?.label, 'New business');
  assert.equal(leadSource({ source: 'import', page_id: 'import:9' })?.label, 'Imported');
});
