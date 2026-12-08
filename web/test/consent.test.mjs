import test from 'node:test';
import assert from 'node:assert/strict';
import { afterYes, consentRequest, saysYes } from '../lib/consentWords.js';
import { textingHours } from '../lib/hours.js';

test('only a whole-message yes counts as written permission', () => {
  for (const yes of ['YES', 'Yes.', 'yes!', ' y ', 'Yes please', 'ok', 'Yep', 'sure']) assert.equal(saysYes(yes), true, yes);
  for (const no of ['', 'yes but call me first', 'no', 'who is this?', 'yesterday', 'STOP', 'maybe']) assert.equal(saysYes(no), false, no);
});

test('the permission request names the sender, the purpose and how to stop', () => {
  const t = consentRequest('Ace Fence');
  for (const part of ['Wright AI Solutions', 'Ace Fence', 'Reply YES', 'marketing texts', 'not a condition of buying', 'Reply STOP']) assert.ok(t.includes(part), part);
  assert.ok(t.length <= 320, `too long: ${t.length}`);
  assert.ok(afterYes().includes('Reply STOP'));
});

test('texting hours follow the lead’s area code', () => {
  const at = (iso) => new Date(iso);
  // 15:30 UTC in December: 8:30 AM Phoenix, 7:30 AM Los Angeles, 10:30 AM New York, 5:30 AM Honolulu.
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '602-555-0142'), true);
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '212-555-0142'), false);   // could be a Pacific phone
  assert.equal(textingHours(at('2026-12-08T15:30:00Z'), '808-555-0142'), false);
  // 00:30 UTC: 5:30 PM Phoenix, 7:30 PM New York, 4:30 PM Los Angeles.
  assert.equal(textingHours(at('2026-12-08T00:30:00Z'), '212-555-0142'), true);
  // 01:30 UTC: 6:30 PM Phoenix, 8:30 PM New York.
  assert.equal(textingHours(at('2026-12-08T01:30:00Z'), '602-555-0142'), true);
  assert.equal(textingHours(at('2026-12-08T01:30:00Z'), '212-555-0142'), false);
  // 03:30 UTC: 8:30 PM Phoenix.
  assert.equal(textingHours(at('2026-12-08T03:30:00Z'), '602-555-0142'), false);
});
