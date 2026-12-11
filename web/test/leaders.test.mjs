// Title badges and Leadership profile rules (lib/leaderRules.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkLeader, monthValue, sinceWords, titleFor, withUsFor } from '../lib/leaderRules.js';

const roles = { drew: 'partner', sam: 'sales' };

test('each name gets its title, the bot none, any other signed-in name is the owner', () => {
  assert.equal(titleFor(roles, 'Drew'), 'Partner');
  assert.equal(titleFor(roles, ' sam '), 'Salesperson');
  assert.equal(titleFor(roles, 'Thomas'), 'Owner');
  assert.equal(titleFor(roles, 'Bot'), '');
  assert.equal(titleFor(roles, 'Bot (draft approved)'), '');
  assert.equal(titleFor(roles, ''), '');
  assert.equal(titleFor(roles, null), '');
});

const good = {
  name: 'Drew',
  handles: 'Sales training',
  bio: 'I have sold for ten years and love helping new callers.',
  phone: '602-555-0123',
  email: '',
  best_times: '',
  since: '2026-11',
};
const now = new Date('2026-12-11T03:00:00Z');

test('a full profile is tidied', () => {
  const r = checkLeader(good, now);
  assert.ok('value' in r);
  assert.equal(r.value.phone, '6025550123');
  assert.equal(r.value.since, '2026-11-01');
});

test('a profile needs what they handle, a bio, a way to reach them and a start month not in the future', () => {
  const field = (/** @type {any} */ f) => {
    const r = checkLeader({ ...good, ...f }, now);
    return 'field' in r ? r.field : '';
  };
  assert.equal(field({ handles: ' ' }), 'handles');
  assert.equal(field({ bio: 'Hi.' }), 'bio');
  assert.equal(field({ phone: '', email: '' }), 'phone');
  assert.equal(field({ phone: '123' }), 'phone');
  assert.equal(field({ phone: '', email: 'nope' }), 'email');
  assert.equal(field({ since: '2027-01' }), 'since');
  assert.equal(field({ since: '' }), 'since');
  assert.equal(field({ since: '2026-12' }), '');
});

test('how long they have been with us', () => {
  assert.equal(withUsFor('2026-12-01', now), 'Joined this month');
  assert.equal(withUsFor('2026-11-01', now), 'With us for 1 month');
  assert.equal(withUsFor('2025-10-01', now), 'With us for 1 year 2 months');
  assert.equal(withUsFor('2024-12-01', now), 'With us for 2 years');
  assert.equal(sinceWords('2026-11-01'), 'November 2026');
  assert.equal(monthValue(new Date('2026-03-15T00:00:00Z')), '2026-03');
  assert.equal(monthValue(null), '');
});

test('LinkedIn, Instagram and Facebook links are optional and must point at that site', async () => {
  const { cleanSocial } = await import('../lib/leaderRules.js');
  assert.equal(cleanSocial('linkedin', ''), '');
  assert.equal(cleanSocial('linkedin', 'linkedin.com/in/drew-smith'), 'https://linkedin.com/in/drew-smith');
  assert.equal(cleanSocial('linkedin', 'https://www.linkedin.com/in/drew-smith/'), 'https://www.linkedin.com/in/drew-smith/');
  assert.equal(cleanSocial('instagram', '@wrightai'), 'https://www.instagram.com/wrightai');
  assert.equal(cleanSocial('facebook', 'https://m.facebook.com/drew.smith'), 'https://m.facebook.com/drew.smith');
  assert.equal(cleanSocial('facebook', 'https://evil.com/facebook.com'), null);
  assert.equal(cleanSocial('instagram', 'javascript:alert(1)'), null);
  assert.equal(cleanSocial('linkedin', 'https://linkedin.com.evil.com/in/x'), null);
  const r = checkLeader({ ...good, instagram: 'https://twitter.com/x' }, now);
  assert.equal('field' in r && r.field, 'instagram');
  const ok = checkLeader({ ...good, facebook: 'facebook.com/drew' }, now);
  assert.ok('value' in ok && ok.value.facebook === 'https://facebook.com/drew' && ok.value.linkedin === '');
});
