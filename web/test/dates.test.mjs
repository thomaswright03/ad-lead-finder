import assert from 'node:assert/strict';
import test from 'node:test';
import { fmtDate } from '../lib/db.js';

test('dates read like "Tue, Dec 8", never 2026-12-08', () => {
  const year = new Date().getUTCFullYear();
  assert.match(fmtDate(`${year}-12-08`), /^\w{3}, Dec 8$/);
  assert.match(fmtDate(new Date(Date.UTC(year, 11, 8))), /^\w{3}, Dec 8$/);
  assert.equal(fmtDate('2020-02-03'), 'Mon, Feb 3, 2020');
  assert.equal(fmtDate(null), '');
  assert.doesNotMatch(fmtDate(new Date()), /\d{4}-\d{2}-\d{2}/);
});
