import assert from 'node:assert/strict';
import test from 'node:test';
import { adFirstText, askAgain, CONFUSED, confusedAgain, isAdAsk, isSpanishAsk } from '../lib/consentWords.js';

// Mobile Mechanic, 2026-12-14: "?" to "Hey, is this your Craigslist ad?" went to a person.
test('a confused first answer gets who we are and the question again', () => {
  for (const s of ['?', '??', ' ? ', 'What?', 'what ad', 'huh', 'Which ad?', 'wdym', '¿Qué?', 'No veo nada']) assert.ok(CONFUSED.test(s), s);
  for (const s of ['yes', 'no', 'who is this?', 'what do you need?', 'Is this Michael?', 'what is this about']) assert.ok(!CONFUSED.test(s), s);
  assert.equal(
    confusedAgain('Hey, is this your Craigslist ad?', 'MOBILE MECHANIC - LOWEST PRICES IN TOWN', 'Thomas Wright', null),
    'It\'s Thomas. I saw your ad on Craigslist, the one that says "MOBILE MECHANIC - LOWEST PRICES IN TOWN". Is that yours?',
  );
  assert.equal(
    confusedAgain('Hey, is this your facebook ad?', 'Sunny Pools', 'Thomas Wright', null, { spanish: true }),
    'Soy Thomas. Vi su anuncio en Facebook, el que dice "Sunny Pools". ¿Es suyo?',
  );
  assert.equal(confusedAgain('Is this sunny pools?', 'Sunny Pools', 'Thomas Wright', null), "It's Thomas. Is this sunny pools?");
});

// Thomas, 2026-12-16: "Hey, is this your Craigslist ad?" with no picture of an ad makes no sense.
test('a Craigslist lead whose ad has no picture is asked if they have an ad, and it is still read as the ad question', () => {
  const en = adFirstText('craigslist', false, { picture: false });
  const es = adFirstText('craigslist', true, { picture: false });
  assert.equal(en, 'Hey, do you have an ad on Craigslist?');
  assert.equal(adFirstText('craigslist'), 'Hey, is this your Craigslist ad?');
  assert.equal(adFirstText('facebook', false, { picture: false }), 'Hey, is this your facebook ad?');
  assert.ok(isAdAsk(en) && isAdAsk(es) && isSpanishAsk(es) && !isSpanishAsk(en));
  assert.equal(askAgain(en, 'Thomas Wright', null), "No, it's Thomas. Do you have an ad on Craigslist?");
  assert.match(confusedAgain(en, 'Junk Hauling', 'Thomas Wright', null), /I saw your ad on Craigslist, the one that says "Junk Hauling"/);
});
