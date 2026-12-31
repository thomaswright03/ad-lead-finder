// The Get Started help (lib/tourWords.js): each person is shown only what they can use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guideFor, tourFor, tourHome, welcomeFor } from '../lib/tourWords.js';

const ids = (who) => guideFor(who).flatMap((g) => g.entries.map((e) => e.id));

test('a salesperson never sees the owner-only pages in Get Started', () => {
  const mine = ids('person');
  for (const owner of ['settings', 'bot-mode', 'profiles-owner', 'payouts-owner', 'dnc-owner', 'screenshots', 'ask-ai', 'records', 'training'])
    assert.ok(!mine.includes(owner), owner);
  assert.ok(!ids('partner').includes('training'));
  // Pages a salesperson does not see (Thomas, 2026-12-11): lib/steps.js SALES_HIDDEN_TABS.
  for (const hidden of ['find', 'import-list', 'no-phone', 'dnc', 'inbox', 'needs-you', 'flyers', 'bot-report']) assert.ok(!mine.includes(hidden), hidden);
  for (const shared of ['call-today', 'what-happened', 'my-conversations', 'emails', 'payouts', 'profile', 'results']) assert.ok(mine.includes(shared), shared);
  for (const both of ['inbox', 'needs-you', 'flyers']) assert.ok(ids('partner').includes(both), both);
  // Nor the pages a partner does not have (Thomas, 2026-12-31): lib/steps.js PARTNER_HIDDEN_TABS.
  for (const hidden of ['call-today', 'find', 'import-list', 'no-phone', 'dnc', 'menu', 'ownership']) assert.ok(!ids('partner').includes(hidden), hidden);
  const words = JSON.stringify([tourFor('partner').slice(0, 6), guideFor('partner')]);
  for (const gone of ['Find leads', 'Call today']) assert.ok(!words.includes(gone), gone);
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
  for (const who of ['owner', 'partner', 'person']) {
    const steps = tourFor(who);
    assert.equal(steps.filter((s) => s.title === 'Payout').length, 1);
    assert.ok(steps.every((s) => s.sel && s.title && s.text && !('only' in s)));
    assert.equal(welcomeFor(who).things.length, 3);
  }
});

test("a partner's tour starts on My work with their jobs, and nobody else gets those steps", () => {
  assert.equal(tourHome('partner'), '/work');
  assert.equal(tourHome('owner'), '/');
  assert.equal(tourHome('person'), '/');
  assert.deepEqual(
    tourFor('partner')
      .slice(0, 5)
      .map((s) => s.title),
    ['What a sale pays you', 'Start here: Interested, never bought', 'Needs you', 'Grow our customers', 'New client'],
  );
  for (const who of ['owner', 'person']) assert.ok(!tourFor(who).some((s) => s.sel.startsWith('.work-')), who);
  assert.equal(guideFor('partner')[0].id, 'first');
  for (const who of ['owner', 'person']) assert.ok(!guideFor(who).some((g) => g.id === 'first'), who);
  // One Priority Leads step each: the partner's says whose the leads are.
  for (const who of ['owner', 'partner']) assert.equal(tourFor(who).filter((s) => s.title === 'Priority Leads').length, 1);
});
