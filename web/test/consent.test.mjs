import test from 'node:test';
import assert from 'node:assert/strict';
import { afterYes, consentRequest, FINE_PRINT, saysYes } from '../lib/consentWords.js';
import { textingHours } from '../lib/hours.js';

test('only a whole-message yes counts as written permission', () => {
  for (const yes of ['YES', 'Yes.', 'yes!', ' y ', 'Yes please', 'ok', 'Yep', 'sure', 'ya', 'Send them', 'yes send them over', 'go ahead', 'Sounds good!', 'please do', 'sure send it']) assert.equal(saysYes(yes), true, yes);
  for (const no of ['', 'yes but call me first', 'no', 'who is this?', 'yesterday', 'STOP', 'maybe', 'send me a price first', 'ok who is this', 'not sure', 'dont send them']) assert.equal(saysYes(no), false, no);
});

test('the permission request reads as a follow-up to the call and ends with the fine print', () => {
  const t = consentRequest('Ace Fence', 'Thomas Wright');
  assert.ok(t.startsWith("Hey, it's Thomas with Wright AI Solutions, following up on our call about ads for Ace Fence. Can I text you a few examples and pricing? Reply YES and I'll send them."), t);
  for (const part of ['Reply YES', 'marketing texts', 'some automated', 'Not required to buy', 'Msg & data rates may apply', 'STOP to opt out']) assert.ok(t.includes(part), part);
  assert.ok(t.endsWith(FINE_PRINT));
  assert.ok(t.length <= 320, `too long: ${t.length}`);
  const after = afterYes();
  for (const part of ['wrightaisolutions.org', 'FLYER40', '$14.99', 'which style you like best', 'Msg frequency varies', 'Reply STOP to opt out']) assert.ok(after.includes(part), part);
  assert.ok(after.length <= 320, `too long: ${after.length}`);
});

test('with no person behind it, the request is signed by the company alone', () => {
  for (const from of [undefined, '', 'Bot', 'Bot (auto)']) {
    const t = consentRequest('Ace Fence', from);
    assert.ok(t.startsWith("Hey, it's Wright AI Solutions, following up on our call about ads for Ace Fence. Can we text you"), t);
    assert.ok(t.endsWith(FINE_PRINT));
  }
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
