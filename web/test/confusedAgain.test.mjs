import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFUSED, confusedAgain } from '../lib/consentWords.js';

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
