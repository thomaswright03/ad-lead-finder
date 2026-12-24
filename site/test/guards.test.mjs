// A walk over every page, route and server action of the order site (security check round 5, issue
// 14): each one either checks who is calling, or is on a list here with the reason it is open.
// A page or action added tomorrow fails this test until someone decides which of the two it is.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const root = new URL('..', import.meta.url).pathname;
/** @param {string} dir @returns {string[]} */
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));

// What counts as a check: the Orders sign-in, the status page's sign-in, Stripe's signature, or the flyer job's one-time token.
const GUARD = /\b(requireAuth|requireAdmin|isAdmin|signedIn|verifyWebhook|spendJobToken)\s*\(/;

// Pages anyone may open, and why.
const OPEN_PAGES = {
  '/': 'the public home page',
  '/privacy': 'public policy',
  '/terms': 'public terms',
  '/sms': 'public SMS program page for carrier review',
  '/order': 'the public order form',
  '/login': 'only shows the sign-in form',
  '/admin/login': 'only shows the status sign-in form',
  '/thanks': "shows one order's thank-you, found by the long random order id in the link",
  '/pay/x': 'the pay link sent to one customer; the long random order id is the key',
  '/photo/x': 'the photo link sent to one customer; the long random order id is the key',
};

test('every page and route of the order site checks the caller or is listed as public', () => {
  const files = walk(join(root, 'app')).filter((f) => /[\\/](page|route)\.js$/.test(f));
  assert.ok(files.length >= 15, 'the walk found the pages');
  const missing = [];
  for (const f of files) {
    const path =
      '/' +
      relative(join(root, 'app'), f)
        .replace(/[\\/]?(page|route)\.js$/, '')
        .replace(/\[[^\]]+\]/g, 'x');
    if (GUARD.test(readFileSync(f, 'utf8')) || OPEN_PAGES[path]) continue;
    missing.push(path);
  }
  assert.deepEqual(missing, [], 'these have no check; add one, or list the page in OPEN_PAGES with a reason');
});

// Actions anyone may call, and what protects each instead.
const OPEN_ACTIONS = {
  login: 'the Orders sign-in itself: per-address and door-wide limits',
  ordersLogout: "ends only the caller's own session",
  adminLogin: "the status page's own sign-in: per-address and door-wide limits",
  adminLogout: "ends only the caller's own status-page session",
  checkPromo: 'public order form: rate limited, says only whether a code is good',
  placeOrder: 'public order form: rate limited, every field checked, refused while paused',
  payNow: "needs the order's long random id; opens only that order's own checkout; refused while paused",
  sendPhoto: "needs the order's long random id; adds photos only to that order",
};

test('every server action of the order site checks the caller or is listed as public', () => {
  const files = [...walk(join(root, 'app')), ...walk(join(root, 'lib'))].filter((f) => f.endsWith('.js') && /^\s*'use server';/.test(readFileSync(f, 'utf8')));
  assert.ok(files.length >= 5, 'the walk found the action files');
  const missing = [];
  const seen = new Set();
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const starts = [...src.matchAll(/^export (?:async )?function (\w+)\s*\(/gm)];
    starts.forEach((m, i) => {
      seen.add(m[1]);
      const body = src.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : src.length);
      if (!GUARD.test(body) && !OPEN_ACTIONS[m[1]]) missing.push(`${relative(root, f)}: ${m[1]}`);
    });
  }
  assert.deepEqual(missing, [], 'these actions have no check; add one, or list the action in OPEN_ACTIONS with a reason');
  for (const name of Object.keys(OPEN_ACTIONS)) assert.ok(seen.has(name), `${name} is listed as open but no longer exists`);
});
