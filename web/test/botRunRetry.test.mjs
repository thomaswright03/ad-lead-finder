// Thai Streching (2026-12-14, 10:39 PM): "Hi yes" to "Hey, is this your Craigslist ad?" got no answer all night. The
// app's start of the bot run left no run on GitHub, and the hourly safety net only runs 8 AM to 7 PM. Now a
// start GitHub does not take is tried again (twice), and night runs every two hours catch the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startBotRun } from '../lib/bot.js';

const withGithub = async (fn) => {
  const old = { repo: process.env.GITHUB_REPO, token: process.env.GITHUB_DISPATCH_TOKEN };
  process.env.GITHUB_REPO = 'owner/repo';
  process.env.GITHUB_DISPATCH_TOKEN = 'test-token';
  try {
    await fn();
  } finally {
    for (const [k, v] of [
      ['GITHUB_REPO', old.repo],
      ['GITHUB_DISPATCH_TOKEN', old.token],
    ]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

/** A fake GitHub that refuses the first `fails` starts. */
const github = (fails) => {
  const calls = [];
  const post = async (url) => {
    calls.push(url);
    return calls.length <= fails ? new Response('Server Error', { status: 500 }) : new Response(null, { status: 204 });
  };
  return { calls, post };
};

test('a bot run GitHub refuses is started again, up to three tries', async () => {
  await withGithub(async () => {
    const twice = github(2);
    assert.equal(await startBotRun({ post: twice.post, wait: 1 }), true);
    assert.equal(twice.calls.length, 3);
    assert.match(twice.calls[0], /actions\/workflows\/text-bot\.yml\/dispatches$/);

    const fine = github(0);
    assert.equal(await startBotRun({ post: fine.post, wait: 1 }), true);
    assert.equal(fine.calls.length, 1, 'a start GitHub took is not repeated');

    const down = github(9);
    assert.equal(await startBotRun({ post: down.post, wait: 1 }), false);
    assert.equal(down.calls.length, 3, 'never more than three tries');
  });
});

test('without the GitHub settings nothing is tried', async () => {
  const old = process.env.GITHUB_DISPATCH_TOKEN;
  delete process.env.GITHUB_DISPATCH_TOKEN;
  try {
    const none = github(0);
    assert.equal(await startBotRun({ post: none.post, wait: 1 }), false);
    assert.equal(none.calls.length, 0);
  } finally {
    if (old !== undefined) process.env.GITHUB_DISPATCH_TOKEN = old;
  }
});

test('the bot also runs at night, so an after-hours reply is never left until 8 AM', () => {
  const yml = readFileSync(new URL('../../.github/workflows/text-bot.yml', import.meta.url), 'utf8');
  const crons = [...yml.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
  const hours = new Set();
  for (const c of crons) {
    const h = c.split(' ')[1];
    for (const part of h.split(',')) {
      const [range, step = '1'] = part.split('/');
      const [a, b = a] = range.split('-').map(Number);
      for (let x = a; x <= b; x += Number(step)) hours.add(x);
    }
  }
  // Every gap between two runs (UTC hours, around the clock) is at most two hours.
  const sorted = [...hours].sort((x, y) => x - y);
  for (let i = 0; i < sorted.length; i += 1) {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 24;
    assert.ok(next - sorted[i] <= 2, `no bot run between ${sorted[i]}:00 and ${next % 24}:00 UTC`);
  }
});
