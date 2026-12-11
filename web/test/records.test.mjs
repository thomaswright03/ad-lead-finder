import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, reminderText } from '../lib/recordsWords.js';

test('the monthly reminder says what is due and exactly what to do', () => {
  const groups = GROUPS.map((g) => ({ ...g, count: g.id === 'orders' ? 3 : 0, oldest: g.id === 'orders' ? '2024-11-01T00:00:00Z' : null }));
  const text = reminderText(groups, 'https://app.example');
  assert.match(text, /Orders and the files customers uploaded: 3 \(kept 2 years after the order/);
  assert.match(text, /1\. Open https:\/\/app\.example\/records and sign in\./);
  assert.match(text, /type your PIN/);
  assert.doesNotMatch(text, /Leads who never bought: 0/);
});

test('with nothing due the reminder says there is nothing to do, and still lists the periods', () => {
  const text = reminderText(
    GROUPS.map((g) => ({ ...g, count: 0, oldest: null })),
    'https://app.example',
  );
  assert.match(text, /There is nothing to do\./);
  assert.doesNotMatch(text, /WHAT TO DO/);
  for (const g of GROUPS) assert.ok(text.includes(`- ${g.title}: ${g.rule}`));
});
