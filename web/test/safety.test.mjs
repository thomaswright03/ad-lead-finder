import assert from 'node:assert/strict';
import test from 'node:test';
import {
  asksNoFollowUp, disallowedLinks, escalationReasons, isCarrierOptOutKeyword, isResubscribeKeyword,
  latestStopRequest, liabilityFlags, stopNeedsPersonReasons, stopRequestReason, CRISIS_REASON,
} from '../lib/safety.js';

test('stop requests in everyday words (the Kaizen rules)', () => {
  for (const t of ['STOP', 'stop!!', 'Unsubscribe', 'please remove me from your contact list', 'leave me alone', 'Stop texts',
    'revoke', 'WHOA! STOP! I already have someone', 'I never signed up for this, stop', "don't text me again", 'take me off your list', 'lose my number']) {
    assert.ok(stopRequestReason(t), t);
  }
  for (const t of ['can you stop by Tuesday?', 'how much is it', 'cancel my order', 'sounds good', 'not interested', 'no thanks']) {
    assert.equal(stopRequestReason(t), null, t);
  }
});

test('the phone company answers STOP itself, so only everyday wording gets our confirmation', () => {
  assert.ok(isCarrierOptOutKeyword('Stop.'));
  assert.ok(!isCarrierOptOutKeyword('please remove me'));
  assert.ok(isResubscribeKeyword('START'));
  assert.ok(asksNoFollowUp('no need to follow up'));
  assert.ok(!asksNoFollowUp('sure, follow up next week'));
});

test('an earlier stop request counts until they text START', () => {
  const at = new Date();
  assert.equal(latestStopRequest([{ direction: 'in', body: 'remove me', created_at: at }, { direction: 'out', body: 'ok' }, { direction: 'in', body: 'hello?' }]).text, 'remove me');
  assert.equal(latestStopRequest([{ direction: 'in', body: 'remove me' }, { direction: 'in', body: 'START' }]), null);
  assert.equal(latestStopRequest([{ direction: 'out', body: 'stop by any time' }]), null);
});

test('replies a person must read', () => {
  assert.deepEqual(escalationReasons('I want a refund or I will sue'), ['legal or complaint wording', 'refund or billing dispute']);
  assert.equal(escalationReasons("I don’t want to live anymore")[0], CRISIS_REASON);
  assert.ok(escalationReasons('can you call me').length);
  assert.ok(escalationReasons("where's my flyer, I paid yesterday").length);
  // A roofer or plumber talking about their trade is not an emergency.
  assert.deepEqual(escalationReasons('we fix leaks and fire damage, how much for the animated one?'), []);
  // A wrong number that asks to stop needs nothing more once texts stop.
  assert.deepEqual(stopNeedsPersonReasons('wrong number, stop'), []);
});

test('only our own site may be linked', () => {
  assert.deepEqual(disallowedLinks('Examples at wrightaisolutions.org and https://www.wrightaisolutions.org/order'), []);
  assert.deepEqual(disallowedLinks('see bit.ly/abc'), ['bit.ly']);
  assert.equal(disallowedLinks('go to https://wrightaisolutions.com now').length, 1);
  assert.deepEqual(disallowedLinks('Basic is $14.99, Quality $18.99'), []);
});

test('wording in a bot text that a person should read', () => {
  const codes = (t, o) => liabilityFlags(t, o).map((f) => f.code);
  assert.deepEqual(codes('Basic flyer is $14.99 at wrightaisolutions.org. No refunds, sorry.'), []);
  assert.deepEqual(codes('Guaranteed to work'), ['guarantee']);
  assert.deepEqual(codes('I can do it for $10'), ['price_not_approved']);
  assert.deepEqual(codes('Yes $10 works', { leadTexts: ['would you take 10?'] }), []);
  assert.ok(codes('This will get you more calls').includes('results_promise'));
  assert.ok(codes("I'm a real person").includes('claims_to_be_human'));
  assert.ok(codes('You will have it within 2 hours').includes('delivery_time_promise'));
  assert.ok(codes('I can give you 20% off').includes('discount_not_approved'));
});
