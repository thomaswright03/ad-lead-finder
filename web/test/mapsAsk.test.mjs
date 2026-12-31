import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adFirstText, askAgain, confusedAgain, isAdAsk, isAdAskNoPicture } from '../lib/consentWords.js';

// A Google Maps lead's text 1 (Thomas, 2026-12-31): "Hey, is this your Google Maps ad?" instead of the Facebook one.
test('a Google Maps lead is asked about its Google Maps ad, with his wording', () => {
  for (const picture of [true, false]) assert.equal(adFirstText('maps', false, picture), 'Hey, is this your Google Maps ad?');
  assert.equal(adFirstText('maps', true), '¿Es este su anuncio de Google Maps?');
  assert.equal(adFirstText('facebook'), 'Hey, is this your facebook ad?');
  assert.equal(adFirstText('craigslist'), 'Hey, is this your Craigslist ad?');
});

test('the Google Maps question is read as an ad question, and asked again in its own words', () => {
  for (const spanish of [false, true]) {
    assert.ok(isAdAsk(adFirstText('maps', spanish)));
    assert.ok(!isAdAskNoPicture(adFirstText('maps', spanish)));
  }
  const q = adFirstText('maps');
  assert.equal(askAgain(q, 'Thomas Wright', null), "No, it's Thomas. Is this your Google Maps ad?");
  assert.equal(confusedAgain(q, 'Desert Fence Repair LLC', 'Thomas Wright', null), "It's Thomas. I saw your business on Google Maps, Desert Fence Repair. Is that yours?");
  assert.equal(askAgain('Hey, is this your facebook ad?', 'Thomas', null), "No, it's Thomas. Is this your facebook ad?");
  assert.match(confusedAgain('Hey, is this your Craigslist ad?', 'Tile Pro', 'Thomas', null), /your ad on Craigslist, the one that says "Tile Pro"/);
});
