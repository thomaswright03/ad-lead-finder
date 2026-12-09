import assert from 'node:assert/strict';
import test from 'node:test';
import { parseList, splitLine } from '../lib/importLeads.js';

test('quoted fields keep their commas', () => {
  assert.deepEqual(splitLine('"Smith, Jones Roofing",602-555-0101,Mesa'), ['Smith, Jones Roofing', '602-555-0101', 'Mesa']);
});

test('a header row picks the columns in any order', () => {
  const { rows, skipped } = parseList('Phone,City,Company\n(480) 555-0102,Tempe,Ace Fence\n+1 623 555 0103,,Bo Plumbing');
  assert.equal(skipped.length, 0);
  assert.deepEqual(rows[0], { business: 'Ace Fence', digits: '4805550102', phone: '480-555-0102', city: 'Tempe', trade: null });
  assert.equal(rows[1].business, 'Bo Plumbing');
});

test('no header: the phone is found wherever it is', () => {
  const { rows } = parseList('Ace Fence, 480.555.0102, Tempe, Fencing\n6025550104\tCal Handyman');
  assert.equal(rows[0].trade, 'Fencing');
  assert.deepEqual([rows[1].business, rows[1].phone], ['Cal Handyman', '602-555-0104']);
});

test('bad lines are skipped with a reason, never guessed', () => {
  const { rows, skipped } = parseList('Ace Fence,480-555-0102\nNo Phone Co,call us\n,602-555-0105\nAce Again,(480) 555 0102');
  assert.equal(rows.length, 1);
  assert.deepEqual(
    skipped.map((s) => s.why),
    ['no 10-digit phone number', 'no business name', 'same number twice in this list'],
  );
});
