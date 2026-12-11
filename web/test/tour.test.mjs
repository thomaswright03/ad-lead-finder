// The Get Started help (lib/tourWords.js): each person is shown only what they can use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guideFor, tourFor, welcomeFor } from '../lib/tourWords.js';

const ids = (who) => guideFor(who).flatMap((g) => g.entries.map((e) => e.id));

test('a salesperson never sees the owner-only pages in Get Started', () => {
  const mine = ids('person');
  for (const owner of ['settings', 'bot-mode', 'profiles-owner', 'payouts-owner', 'dnc-owner', 'screenshots', 'ask-ai', 'records']) assert.ok(!mine.includes(owner), owner);
  for (const shared of ['call-today', 'what-happened', 'inbox', 'flyers', 'payouts', 'profile']) assert.ok(mine.includes(shared), shared);
});

test('the owner sees the owner pages, a partner sees Pause everything', () => {
  assert.ok(ids('owner').includes('settings'));
  assert.ok(!ids('owner').includes('profile'));
  assert.ok(ids('partner').includes('pause-partner'));
  assert.ok(!ids('person').includes('pause-partner'));
});

test('every entry follows the template, and ids are unique on the page', () => {
  for (const who of ['owner', 'partner', 'person']) {
    const all = guideFor(who).flatMap((g) => g.entries);
    assert.equal(new Set(all.map((e) => e.id)).size, all.length);
    for (const e of all) {
      assert.ok(e.name && e.what && e.how.length >= 1, e.id);
      assert.ok(!('only' in e) || Array.isArray(e.only));
    }
  }
});

test('the tour has one Payout step for each person, and the welcome three things', () => {
  for (const who of ['owner', 'person']) {
    const steps = tourFor(who);
    assert.equal(steps.filter((s) => s.title === 'Payout').length, 1);
    assert.ok(steps.every((s) => s.sel && s.title && s.text && !('only' in s)));
    assert.equal(welcomeFor(who).things.length, 3);
  }
});
