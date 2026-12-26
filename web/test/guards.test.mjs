// Deny by default (security check round 4, issue 9): the proxy's public list, and a walk over every
// page, route and server action that fails when one has no sign-in check of its own.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { gate, isPublicPath } from '../lib/publicPaths.js';

const root = new URL('..', import.meta.url).pathname;
/** @param {string} dir @returns {string[]} */
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const cookie = 'a'.repeat(43);

test('the proxy lets through only the public list without a sign-in cookie', () => {
  for (const p of [
    '/login',
    '/forgot',
    '/reset/abc',
    '/join/abc',
    '/unsubscribe/abc',
    '/admin',
    '/admin/login',
    '/api/twilio/sms',
    '/api/email/inbound',
    '/api/bot/send',
    '/api/watchdog',
    '/api/contract-events', // the contract app: signed
    '/_next/static/x.js',
    '/icon.png',
    '/examples/intro-1.mp4', // the videos texted to leads: Twilio fetches them with no sign-in
    '/api/adpic/abc', // a lead's own Facebook ad picture, texted to them: Twilio fetches it with no sign-in
    '/api/sample/abc', // a Facebook Campaign 3.0 lead's own sample flyer, texted to them: the same
  ]) {
    assert.equal(gate(p, undefined), 'pass', p);
  }
  for (const p of ['/', '/leads', '/leads/abc', '/settings', '/payouts', '/texts', '/a-page-added-tomorrow', '/loginx', '/administrator', '/owner/x', '/ownerx']) {
    assert.equal(gate(p, undefined), 'login', p);
    assert.equal(gate(p, 'not-a-session'), 'login', p);
    assert.equal(gate(p, cookie), 'pass', p);
    assert.equal(gate(p, undefined, cookie), 'pass', `${p} with the owner's cookie`);
    assert.equal(gate(p, 'x', 'y'), 'login', p);
  }
  for (const p of ['/api/ask', '/api/pictures/abc', '/api/flyer/abc', '/api/leaders/photo/abc', '/api/new-tomorrow', '/api/pictures/x.png']) {
    assert.equal(gate(p, undefined), 'refuse', p);
  }
});

// What counts as a check: the sign-in guards, the status page's own login, a webhook signature, a
// one-time job token or a signed link token.
const GUARD =
  /\b(requireAuth|requireOwner|requireAdmin|acting|salesAway|salesRefused|leadGuard|needsYouGuard|isAdmin|spendBotToken|verifyWebhook|validSignature|validTelnyxSignature|validContractSignature|fromTwilio|sameSecret)\s*\(|\bsession\(\)|\bpersonBy(Setup|Reset)Token\(|\bunsubscribe\w*\(/;

test('every page and route that is not public checks the sign-in itself', () => {
  const files = walk(join(root, 'app')).filter((f) => /[\\/](page|route)\.js$/.test(f));
  assert.ok(files.length > 30, 'the walk found the pages');
  const missing = [];
  for (const f of files) {
    const path =
      '/' +
      relative(join(root, 'app'), f)
        .replace(/[\\/]?(page|route)\.js$/, '')
        .replace(/\[[^\]]+\]/g, 'x');
    const src = readFileSync(f, 'utf8');
    if (GUARD.test(src)) continue;
    // A page that is nothing but one component: that component does the check.
    if (DELEGATES[path] && GUARD.test(readFileSync(join(root, DELEGATES[path]), 'utf8')) && src.includes(DELEGATES[path].match(/(\w+)\.js$/)[1])) continue;
    // A public page with no check of its own must be one that shows nothing private.
    if (isPublicPath(path === '/' ? '/' : path) && OPEN_PAGES.includes(path)) continue;
    missing.push(path);
  }
  assert.deepEqual(missing, [], 'these have no sign-in check; add one, or list the page in OPEN_PAGES with a reason');
});
const DELEGATES = { '/': 'components/Queue.js', '/messages': 'components/Queue.js' };
// Public pages that only show a form: the action behind each form does the checking. And the picture
// of a lead's own Facebook ad for Twilio (app/api/adpic): only by its long random token, only for a lead
// in the Facebook ad campaign, and it is the ad the business itself shows the public. And a sample flyer
// made for one Facebook Campaign 3.0 lead (app/api/sample): the same, by token, that campaign only, stamped.
const OPEN_PAGES = ['/login', '/owner', '/forgot', '/admin/login', '/api/adpic/x', '/api/sample/x'];

test('every server action checks who is calling before it does anything', () => {
  const files = [...walk(join(root, 'app')), ...walk(join(root, 'lib'))].filter((f) => f.endsWith('.js') && /^\s*'use server';/.test(readFileSync(f, 'utf8')));
  assert.ok(files.length >= 8, 'the walk found the action files');
  const missing = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const starts = [...src.matchAll(/^export async function (\w+)\s*\(/gm)];
    starts.forEach((m, i) => {
      const body = src.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : src.length);
      if (GUARD.test(body) || OPEN_ACTIONS[m[1]]) return;
      // A helper in the same file that itself checks counts: the action calls it first.
      const helpers = [...body.matchAll(/\bawait (\w+)\(/g)].map((h) => h[1]);
      const checked = helpers.some((h) => {
        const def = src.match(new RegExp(`(?:^|\\n)(?:export )?async function ${h}\\s*\\([\\s\\S]*?\\n}`));
        return def && GUARD.test(def[0]);
      });
      if (!checked) missing.push(`${relative(root, f)}: ${m[1]}`);
    });
  }
  assert.deepEqual(missing, [], 'these actions have no sign-in check; add one, or list the action in OPEN_ACTIONS with a reason');
});
// Actions anyone may call, and what protects each instead.
const OPEN_ACTIONS = {
  login: 'the sign-in itself: per-address and per-account limits',
  ownerLogin: 'the owner sign-in itself: per-address and owner-wide limits, then an emailed code',
  ownerCode: 'needs the code emailed to the owner and the browser that asked for it; five tries',
  logout: "ends only the caller's own session",
  forgotAction: 'rate limited; the same answer for everyone',
  resetAction: 'needs the one-time reset token',
  choosePassword: 'needs the one-time setup token',
  stopViewAction: 'only clears the caller\'s own "view as" cookie',
  adminLogin: "the status page's own sign-in, rate limited",
  adminLogout: "ends only the caller's own status-page session",
};
