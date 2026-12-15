import assert from 'node:assert/strict';
import test from 'node:test';
import { assemble, dueSlot, jobState, leadDays, leadsState, nextRun } from '../lib/statusCore.js';
import { hello, shortName } from '../lib/consentWords.js';
import { APPROVED_PRICES } from '../lib/safety.js';
import { PRICE_LIST } from '../lib/prices.js';

const at = (s) => new Date(s);

test('the morning lead run is due at 13:17 UTC and missed 3 hours later', () => {
  const now = at('2026-12-08T17:00:00Z');
  assert.equal(nextRun('daily-leads', now).toISOString(), '2026-12-08T21:17:00.000Z'); // the afternoon run
  assert.equal(dueSlot('daily-leads', now).toISOString(), '2026-12-08T13:17:00.000Z');
  const yesterday = [{ result: 'success', started_at: at('2026-12-07T13:25:00Z'), finished_at: at('2026-12-07T13:50:00Z') }];
  assert.equal(jobState('daily-leads', yesterday, now).status, 'down');
  assert.match(jobState('daily-leads', yesterday, now).detail, /^Missed/);
  const today = [{ result: 'success', started_at: at('2026-12-08T13:24:00Z'), finished_at: at('2026-12-08T14:10:00Z'), leads: 22, target: 20, detail: 'Saved 22 leads' }];
  assert.equal(jobState('daily-leads', today, now).status, 'ok');
  assert.equal(jobState('daily-leads', [], now).status, 'unknown');
  assert.equal(jobState('daily-leads', [{ ...today[0], result: 'failure' }], now).status, 'down');
});

test('a daily lead run recorded as a success with no lead count is never OK', () => {
  // What a crash that left its step green used to record (runs.py now records it as a failure).
  const now = at('2026-12-08T17:00:00Z');
  const crashed = [{ result: 'success', started_at: at('2026-12-08T13:24:00Z'), finished_at: at('2026-12-08T13:30:00Z'), leads: null, target: null }];
  const s = jobState('daily-leads', crashed, now);
  assert.equal(s.status, 'down');
  assert.match(s.detail, /no lead count/);
  assert.equal(s.last_success, null);
  // A test run limited to a few companies has a count and no target: that is a real success.
  assert.equal(jobState('daily-leads', [{ ...crashed[0], leads: 2, counts: { limit: 5 } }], now).status, 'ok');
});

test('the text bot is expected hourly 8 AM to 7 PM Phoenix and every two hours at night', () => {
  const night = at('2026-12-08T10:00:00Z'); // 3 AM in Phoenix: the last run was the 1:37 AM night run
  const last = [{ result: 'success', started_at: at('2026-12-08T08:37:00Z'), finished_at: at('2026-12-08T08:38:00Z') }];
  assert.equal(jobState('text-bot', last, night).status, 'ok');
  // No run since 7:07 PM: by 3 AM the 9 PM, 11 PM and 1 AM night runs are missing.
  const evening = [{ result: 'success', started_at: at('2026-12-08T02:07:00Z'), finished_at: at('2026-12-08T02:08:00Z') }];
  assert.equal(jobState('text-bot', evening, night).status, 'down');
  const midday = at('2026-12-08T19:30:00Z'); // 12:30 PM: runs at 15:07..19:07 UTC should be on record
  assert.equal(jobState('text-bot', last, midday).status, 'down');
});

test('overall is the worst Important status', () => {
  const rows = [
    { tier: 'basic', status: 'down' },
    { tier: 'important', status: 'ok' },
    { tier: 'important', status: 'warning' },
    { tier: 'key', status: 'ok' },
  ];
  const s = assemble('x', rows, at('2026-12-08T12:00:00Z'));
  assert.equal(s.overall, 'warning');
  assert.deepEqual(
    s.functions.map((f) => f.tier),
    ['important', 'important', 'key', 'basic'],
  );
  assert.equal(s.checked_at, '2026-12-08T12:00:00.000Z');
});

test('the first text never cuts a business name mid-word', () => {
  const name = 'The Extraordinarily Long Named Residential and Commercial Landscaping Company of Greater Phoenix LLC';
  const short = shortName(name);
  assert.ok(short.length <= 40 && name.startsWith(short) && name[short.length] === ' ');
  assert.equal(hello('Ace Fence LLC'), 'Hey is this Ace Fence or the owner of Ace Fence?');
});

test('the bot may write exactly the prices on the one price list', () => {
  assert.deepEqual([...APPROVED_PRICES].sort(), PRICE_LIST.packages.flatMap((p) => [p.full, p.promo]).sort());
  assert.ok(APPROVED_PRICES.includes(19.19) && APPROVED_PRICES.includes(86.99) && !APPROVED_PRICES.includes(14.99));
});

test('the lead search runs twice a day: 6:17 AM and 2:17 PM Phoenix', () => {
  const noon = at('2026-12-08T19:00:00Z'); // 12 PM in Phoenix
  assert.equal(nextRun('daily-leads', noon).toISOString(), '2026-12-08T21:17:00.000Z');
  assert.equal(dueSlot('daily-leads', noon).toISOString(), '2026-12-08T13:17:00.000Z');
  const morning = [{ result: 'success', started_at: at('2026-12-08T13:20:00Z'), finished_at: at('2026-12-08T14:40:00Z'), leads: 6, target: 20 }];
  assert.equal(jobState('daily-leads', morning, noon).status, 'ok');
  // The afternoon run is due by 5:17 PM Phoenix; without it the search shows as missed.
  const evening = at('2026-12-09T01:00:00Z');
  assert.equal(jobState('daily-leads', morning, evening).status, 'down');
  assert.match(jobState('daily-leads', morning, evening).detail, /^Missed/);
  const afternoon = [{ ...morning[0], started_at: at('2026-12-08T21:21:00Z'), finished_at: at('2026-12-08T22:40:00Z') }, ...morning];
  assert.equal(jobState('daily-leads', afternoon, evening).status, 'ok');
});

test('the daily target is per day: the runs of a day are added up', () => {
  const run = (started, leads, target = 20, extra = {}) => ({
    result: 'success',
    started_at: at(started),
    finished_at: at(started),
    leads,
    target,
    detail: `Saved ${leads}`,
    ...extra,
  });
  const runs = [
    run('2026-12-08T21:20:00Z', 9, 20, {
      counts: { funnel: { 'page has > 9 ads': 30, 'account already checked': 50, 'companies to look up': 12 }, failed: { 'number outside our area codes': 7 } },
    }), // Dec 8, 2:20 PM Phoenix
    run('2026-12-08T13:20:00Z', 6, 20, { counts: { funnel: { 'page has > 9 ads': 10, 'no image': 2 } } }), // Dec 8, 6:20 AM
    run('2026-12-08T17:00:00Z', 3, null, { counts: { limit: 5 } }), // a test run: not counted
    { ...run('2026-12-08T18:00:00Z', 4), result: 'failure' }, // failed: not counted
    run('2026-12-07T21:20:00Z', 12),
    run('2026-12-07T13:20:00Z', 10),
    run('2026-12-07T03:00:00Z', 5), // 8 PM Dec 6 in Phoenix
  ];
  const now = at('2026-12-09T03:00:00Z'); // 8 PM Dec 8 in Phoenix
  const days = leadDays(runs, now);
  assert.deepEqual(
    days.map((d) => [d.day, d.leads, d.runs, d.complete]),
    [
      ['2026-12-08', 15, 2, true],
      ['2026-12-07', 22, 2, true],
      ['2026-12-06', 5, 1, true],
    ],
  );
  // Before the afternoon run, today is not complete: only the morning run is in.
  const noon = at('2026-12-08T19:00:00Z');
  const sofar = leadDays(
    runs.filter((r) => r.started_at < noon),
    noon,
  );
  assert.deepEqual([sofar[0].day, sofar[0].leads, sofar[0].complete], ['2026-12-08', 6, false]);

  const base = { status: 'ok', detail: '', last_success: null, next_expected_run: '2026-12-08T21:17:00.000Z' };
  // At noon: yesterday (Dec 7) met the target with 22 across two runs; today's morning run is "so far".
  const s = leadsState(base, sofar, 6, noon);
  assert.equal(s.status, 'ok');
  assert.match(
    s.detail,
    /^Yesterday: 22 leads to call, daily target 20 met\. Per run: 6:20 AM 10, 2:20 PM 12\. Today so far: 6 leads to call from 1 run; the next run starts Dec 8, 2:17 PM\./,
  );
  // In the evening: Dec 8 is complete with 15 of 20, so the row is a Warning naming both runs.
  const w = leadsState({ ...base, next_expected_run: null }, days, 15, now);
  assert.equal(w.status, 'warning');
  assert.match(
    w.detail,
    /^Today the lead search saved 15 leads to call \(its 2 runs added up\); the daily target is 20\. Per run: 6:20 AM 6, 2:20 PM 9\. Removed most: page has > 9 ads \(40\), number outside our area codes \(7\), no image \(2\)\. Saved 9$/,
  );
  assert.equal(w.last_success, '2026-12-07T21:20:00.000Z'); // the last run of the last day that met it
  // A failed search stays Down whatever the counts.
  assert.equal(leadsState({ ...base, status: 'down', detail: 'Missed.' }, days, 0, now).status, 'down');
});

test('the watchdog emails a short day once its afternoon run is in, and never a morning run alone', async () => {
  const { splitDays } = await import('../lib/watchdog.js');
  const row = (id, started, leads) => ({
    id,
    job: 'daily-leads',
    result: 'success',
    started_at: at(started),
    finished_at: at(started),
    leads,
    target: 20,
    detail: `Saved ${leads}`,
  });
  const morning = row(1, '2026-12-08T13:20:00Z', 6);
  // Only the morning run is in: the day is not over, so nothing is said and nothing is marked.
  let split = splitDays([morning], leadDays([morning], at('2026-12-08T19:00:00Z')));
  assert.deepEqual(split, { quiet: [], short: [] });
  // The afternoon run brought the day to 26: the morning row is marked without an email.
  const good = row(2, '2026-12-08T21:20:00Z', 20);
  split = splitDays([morning], leadDays([good, morning], at('2026-12-08T23:00:00Z')));
  assert.deepEqual(split, { quiet: [1], short: [] });
  // Both runs short: one email line for the day, both rows marked.
  const poor = row(3, '2026-12-08T21:20:00Z', 4);
  split = splitDays([morning, poor], leadDays([poor, morning], at('2026-12-08T23:00:00Z')));
  assert.deepEqual(split.quiet, []);
  assert.deepEqual(
    split.short.map((d) => [d.day, d.leads, d.runs, d.ids]),
    [['2026-12-08', 10, 2, [1, 3]]],
  );
  // A day that is over counts as complete even if its afternoon run never came (that is emailed as missed).
  split = splitDays([morning], leadDays([morning], at('2026-12-09T08:00:00Z')));
  assert.deepEqual(
    split.short.map((d) => [d.leads, d.ids]),
    [[6, [1]]],
  );
});

test('the Ad screenshots row: every 3 hours 7:37 AM to 7:37 PM, Down when the last run failed, Warning when a screenshot waits', async () => {
  const { shotsState, shotHours, DB_ROWS } = await import('../lib/statusCore.js');
  assert.ok(DB_ROWS.some(([key, tier]) => key === 'job_shots' && tier === 'key'));
  const now = at('2026-12-09T18:00:00Z'); // 11 AM Phoenix
  assert.equal(nextRun('ad-shots', now).toISOString(), '2026-12-09T20:37:00.000Z');
  assert.equal(nextRun('ad-shots', at('2026-12-10T04:00:00Z')).toISOString(), '2026-12-10T14:37:00.000Z'); // after 7:37 PM: next morning
  const ok = [{ result: 'success', started_at: at('2026-12-09T17:37:00Z'), finished_at: at('2026-12-09T17:38:00Z'), detail: 'No screenshots were waiting.' }];
  assert.equal(shotsState(jobState('ad-shots', ok, now), {}, now).status, 'ok');
  const failed = shotsState(jobState('ad-shots', [{ ...ok[0], result: 'failure' }], now), { waiting: 1 }, now);
  assert.equal(failed.status, 'down');
  assert.match(failed.detail, /1 screenshot text is waiting/);
  const late = shotsState(jobState('ad-shots', ok, now), { waiting: 2, late: 1, oldest: at('2026-12-09T15:00:00Z') }, now);
  assert.equal(late.status, 'warning');
  assert.match(late.detail, /waited over 2 hours/);
  assert.equal(shotsState(jobState('ad-shots', [], now), {}, now).status, 'unknown');
  assert.equal(shotHours(now), true);
  assert.equal(shotHours(at('2026-12-09T12:00:00Z')), false); // 5 AM Phoenix
});

test('a local or test copy never asks the live apps for their status: the address is blank outside production', async () => {
  const { otherAppUrl, remoteRows } = await import('../lib/statusCore.js');
  assert.equal(otherAppUrl('', 'https://live.example', { VERCEL_ENV: 'preview' }), '');
  assert.equal(otherAppUrl(undefined, 'https://live.example', {}), '');
  assert.equal(otherAppUrl('', 'https://live.example/', { VERCEL_ENV: 'production' }), 'https://live.example');
  assert.equal(otherAppUrl('http://localhost:3001/', 'https://live.example', {}), 'http://localhost:3001');
  process.env.ADMIN_STATUS_TOKEN = 'a-long-enough-token-for-the-test-1234567890';
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => {
    asked += 1;
    throw new Error('no network in tests');
  };
  try {
    const rows = await remoteRows('site', '');
    assert.equal(asked, 0);
    assert.ok(rows.length > 0 && rows.every((r) => r.status === 'unknown' && /address is not set \(SITE_URL\)/.test(r.detail)));
  } finally {
    globalThis.fetch = real;
    delete process.env.ADMIN_STATUS_TOKEN;
  }
});

test('an Important row goes Down the moment something it needs is Down, and the overall status follows', async () => {
  const { assemble, withNeeds } = await import('../lib/statusCore.js');
  const r = (key, tier, status, detail = '') => ({ key, tier, name: key, status, detail, last_success: null });
  const rows = [
    r('flyers_emailed', 'important', 'ok', 'Every finished flyer on a paid order has been emailed.'),
    r('resend', 'basic', 'down', 'RESEND_API_KEY is not set.'),
    r('flyers_made', 'important', 'ok'),
    r('github', 'key', 'ok'),
    r('claude', 'key', 'ok'),
    r('job_orders', 'key', 'ok'),
  ];
  const out = Object.fromEntries(withNeeds(rows).map((x) => [x.key, x]));
  assert.equal(out.flyers_emailed.status, 'down');
  assert.match(out.flyers_emailed.detail, /"resend" is down \(RESEND_API_KEY is not set\)/);
  assert.equal(out.flyers_made.status, 'ok');
  assert.equal(assemble('x', rows).overall, 'down');
  // The dispatch that starts flyer runs is broken: flyers can't be made either.
  const noDispatch = rows.map((x) =>
    x.key === 'resend' ? { ...x, status: 'ok' } : x.key === 'github' ? { ...x, status: 'down', detail: 'GITHUB_DISPATCH_TOKEN is missing.' } : x,
  );
  assert.equal(Object.fromEntries(withNeeds(noDispatch).map((x) => [x.key, x])).flyers_made.status, 'down');
});

test('"last success" is never made up: an OK row that never succeeded says never', async () => {
  const { appRows } = await import('../lib/statusCore.js');
  const rows = await appRows('web', { calls: async () => ({ status: 'ok', detail: 'fine' }) });
  assert.equal(rows.find((x) => x.key === 'calls').last_success, null);
});

test('the kill switch row reads Pause everything, and an unreadable setting is Down, not OK', async () => {
  const { switchesState } = await import('../lib/statusCore.js');
  assert.equal(switchesState(null).status, 'down');
  assert.equal(switchesState([]).status, 'ok');
  assert.match(switchesState([]).detail, /kill switch\) is off/);
  const on = switchesState([
    { key: 'pause_all', value: 'on' },
    { key: 'mode', value: 'on' },
  ]);
  assert.equal(on.status, 'warning');
  assert.match(on.detail, /is ON/);
});

test('follow-up nudges follow the text bot run and the switches', async () => {
  const { dripState } = await import('../lib/statusCore.js');
  const ok = { status: 'ok', detail: '', last_run: null, next_expected_run: null };
  const d = { texts: 2, emails: 1, last: '2026-12-10T20:00:00Z' };
  assert.equal(dripState(ok, { mode: 'on' }, d).status, 'ok');
  assert.equal(dripState({ ...ok, status: 'down', detail: 'Missed.' }, { mode: 'on' }, d).status, 'down');
  assert.equal(dripState({ ...ok, status: 'down', detail: 'Missed.' }, { mode: 'off' }, d).status, 'ok');
  assert.equal(dripState(ok, { mode: 'on', pause_all: 'on' }, d).status, 'warning');
  assert.equal(dripState(ok, { mode: 'on' }, d).last_success, '2026-12-10T20:00:00.000Z');
});

test('text delivery reports: none at all is a Warning, no texts is Unknown', async () => {
  const { deliveryState } = await import('../lib/statusCore.js');
  assert.equal(deliveryState({ sent: 0, reported: 0, failed: 0, last: null }).status, 'unknown');
  assert.equal(deliveryState({ sent: 6, reported: 0, failed: 0, last: null }).status, 'warning');
  assert.equal(deliveryState({ sent: 10, reported: 10, failed: 5, last: null }).status, 'warning');
  assert.equal(deliveryState({ sent: 10, reported: 9, failed: 1, last: '2026-12-10T20:00:00Z' }).status, 'ok');
});

test('emails to leads: missing settings are Down, a failed last send is Down, paused is a Warning', async () => {
  const { leadEmailsState, emailWebhookState } = await import('../lib/statusCore.js');
  const env = { ready: true, postal: true, paused: false };
  const d = { stuck: 0, last_sent: '2026-12-10T20:00:00Z', last_failed: null, bounced: 0 };
  assert.equal(leadEmailsState(env, d).status, 'ok');
  assert.equal(leadEmailsState({ ...env, ready: false }, d).status, 'down');
  assert.equal(leadEmailsState({ ...env, postal: false }, d).status, 'down');
  assert.equal(leadEmailsState({ ...env, paused: true }, d).status, 'warning');
  assert.equal(leadEmailsState(env, { ...d, stuck: 1 }).status, 'down');
  assert.equal(leadEmailsState(env, { ...d, last_failed: '2026-12-10T21:00:00Z', failed_why: 'bad key' }).status, 'down');
  assert.equal(emailWebhookState({ secret: false }, { sent: 0, reported: 0, last_in: null }).status, 'down');
  assert.equal(emailWebhookState({ secret: true }, { sent: 0, reported: 0, last_in: null }).status, 'unknown');
  assert.equal(emailWebhookState({ secret: true }, { sent: 4, reported: 0, last_in: null }).status, 'warning');
  assert.equal(emailWebhookState({ secret: true }, { sent: 4, reported: 3, last_in: null }).status, 'ok');
});

test('the status JSON names the product and keeps the CAO format fields on every row', async () => {
  const { assemble, DB_ROWS, APP_ROWS } = await import('../lib/statusCore.js');
  const now = new Date('2026-12-10T20:00:00Z');
  const rows = [...DB_ROWS, ...APP_ROWS.web, ...APP_ROWS.site].map(([key, tier, name]) => ({
    key,
    tier,
    name,
    status: 'ok',
    last_checked: now.toISOString(),
    last_success: null,
    next_expected_run: null,
    detail: '',
  }));
  const s = assemble('Wright AI Flyer Service', rows, now);
  assert.equal(s.product, 'Wright AI Flyer Service');
  assert.equal(s.overall, 'ok');
  for (const f of s.functions) {
    assert.ok(['important', 'key', 'basic'].includes(f.tier));
    assert.ok(['ok', 'warning', 'down', 'unknown'].includes(f.status));
    for (const k of ['name', 'last_checked', 'last_success', 'next_expected_run', 'detail']) assert.ok(k in f, `${f.name} lacks ${k}`);
  }
  assert.ok(s.functions.some((f) => f.key === 'switches' && f.tier === 'basic'));
  assert.ok(s.functions.some((f) => f.key === 'emails' && f.tier === 'important'));
});

test(
  'a row checked live and passing reports this moment as its last success; a failing one does not',
  { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' },
  async () => {
    const { default: postgres } = await import('postgres');
    const { databaseRows } = await import('../lib/statusCore.js');
    const { applySchema } = await import('./applySchema.mjs');
    const now = new Date('2026-12-11T09:00:00Z');
    const sql = postgres(process.env.TEST_DATABASE_URL, { max: 2, onnotice: () => {} });
    try {
      await applySchema(sql);
      const rows = await databaseRows(sql, now);
      const db = rows.find((r) => r.key === 'database');
      assert.equal(db.status, 'ok');
      assert.equal(db.last_success, now.toISOString()); // before: null, shown as "Last success: never"
      assert.ok(!('live' in db)); // the marker stays inside; the page's format is unchanged
    } finally {
      await sql.end();
    }
    const dead = postgres('postgresql://127.0.0.1:9/none', { max: 1, connect_timeout: 2, backoff: () => 0.1 });
    try {
      const rows = await databaseRows(dead, now);
      const db = rows.find((r) => r.key === 'database');
      assert.equal(db.status, 'down');
      assert.equal(db.last_success, null);
    } finally {
      await dead.end({ timeout: 1 });
    }
  },
);

test('the database not answering is told apart from being signed out', async () => {
  const { default: postgres } = await import('postgres');
  const { dbAnswers, OUTAGE_WORDS } = await import('../lib/outage.js');
  const dead = postgres('postgresql://127.0.0.1:9/none', { max: 1, connect_timeout: 2, backoff: () => 0.1 });
  try {
    assert.equal(await dbAnswers(dead), false);
  } finally {
    await dead.end({ timeout: 1 });
  }
  if (process.env.TEST_DATABASE_URL) {
    const sql = postgres(process.env.TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
      assert.equal(await dbAnswers(sql), true);
    } finally {
      await sql.end();
    }
  }
  assert.match(OUTAGE_WORDS, /not saved/);
  assert.match(OUTAGE_WORDS, /Try again/);
});
