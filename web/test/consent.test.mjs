import test from 'node:test';
import assert from 'node:assert/strict';
import { afterHello, afterYes, consentRequest, examplePictures, FINE_PRINT, hello, isHello, saysNo, saysYes, STOP_LINE } from '../lib/consentWords.js';
import { existsSync } from 'node:fs';
import { sendSms } from '../lib/twilio.js';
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
  for (const part of ['wrightaisolutions.org', 'FLYER40', '$14.99', 'which style you like best', "(if you say STOP we'll leave you alone)"]) assert.ok(after.includes(part), part);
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
  // 05:30 UTC: 9:30 PM Los Angeles, past midnight in New York. Late evening out west is not inside the hours.
  assert.equal(textingHours(at('2026-12-08T05:30:00Z'), '212-555-0142'), false);
  assert.equal(textingHours(at('2026-12-08T05:30:00Z'), '801-555-0142'), false);
  assert.equal(textingHours(at('2026-12-08T07:30:00Z'), '415-555-0142'), false);
});

test('text 1 asks if it is them, and text 2 says who we are and sends the examples', () => {
  const one = hello('Ace Fence');
  assert.equal(one, 'Hey is this Ace Fence or the owner of Ace Fence?');
  assert.equal(isHello(one), true);
  assert.equal(isHello(consentRequest('Ace Fence', 'Thomas')), false);
  const two = afterHello('Thomas Wright');
  assert.equal(two, "It's Thomas, we spoke on the phone about your ads. Here are three examples of what we make. Which style do you like best? (if you say STOP we'll leave you alone).");
  assert.equal(STOP_LINE, "(if you say STOP we'll leave you alone)");
  for (const not of ['wrightaisolutions.org', 'FLYER40', '$']) assert.ok(!two.includes(not), not);
  assert.ok(afterHello('Bot', 'Mike Jones').startsWith("It's Mike, we spoke"));
  assert.ok(two.length <= 320, String(two.length));
  assert.ok(afterHello('Bot').startsWith("It's Thomas, we spoke"));
  assert.ok(afterHello('Bot, sent by Mike', '').startsWith("It's Thomas, we spoke"));
});

test('only a plain no or wrong number counts as "not me"', () => {
  for (const no of ['No', 'nope.', 'Wrong number', 'not me', 'You have the wrong number']) assert.equal(saysNo(no), true, no);
  for (const yes of ['Yes', 'yeah who is this', 'This is Bob', '?', 'speaking', 'no problem, yes']) assert.equal(saysNo(yes), false, yes);
});

test('text 2 goes out with the three examples', async () => {
  const pics = examplePictures();
  assert.deepEqual(pics, ['basic.jpg', 'quality.jpg', 'animated.mp4'].map((n) => `https://lead-calls-parkless.vercel.app/examples/${n}`));
  for (const p of pics) assert.ok(existsSync(new URL(`../public/examples/${p.split('/').pop()}`, import.meta.url)), p);
  process.env.TWILIO_ACCOUNT_SID = 'ACtest'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+16025550100';
  let sent;
  const post = async (url, opts) => { sent = opts.body; return new Response(JSON.stringify({ sid: 'SM1', status: 'queued' }), { status: 201 }); };
  await sendSms('602-555-0123', 'hi', post, pics);
  assert.deepEqual(sent.getAll('MediaUrl'), pics);
  await sendSms('602-555-0123', 'hi', post);
  assert.deepEqual(sent.getAll('MediaUrl'), []);
});

test('test numbers are read as ten digits, without doubles or junk', async () => {
  const { readTestPhones } = await import('../lib/testWords.js');
  assert.deepEqual(readTestPhones('(801) 555-0100, 801-555-0100; +1 602 555 0101\nnope'), ['8015550100', '6025550101']);
  assert.deepEqual(readTestPhones(''), []);
});
