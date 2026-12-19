import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_BY, autoOnValue, autoStep, howMany, stepTimes } from '../lib/autoKnowRules.js';

// Phoenix is UTC-7 all year.
const at = (hhmm, day = '2026-12-14') => new Date(`${day}T${hhmm}:00-07:00`);

test('auto "I know them": off unless switched on (shipped paused)', () => {
  assert.equal(autoOnValue(null), false);
  assert.equal(autoOnValue(''), false);
  assert.equal(autoOnValue('off'), false);
  assert.equal(autoOnValue('yes'), false);
  assert.equal(autoOnValue('on'), true);
  assert.equal(autoOnValue(' ON '), true);
  assert.match(AUTO_BY, /^Bot/, "the bot sends: the lead gets no owner, and the text counts as the bot's");
});

test('auto "I know them": once a day, 3 PM to 4 PM Phoenix, a step every 5 minutes (Thomas 2026-12-19)', () => {
  for (const t of ['08:00', '14:59', '16:00', '19:00', '03:00']) assert.equal(autoStep(at(t)).kind, 'none', t);
  for (const t of ['15:00', '15:04', '15:30', '15:59']) assert.equal(autoStep(at(t)).kind, 'batch', t);
  assert.equal(/** @type {any} */ (autoStep(at('15:30'))).start.toISOString(), at('15:00').toISOString());
  const slot = (t, day) => /** @type {any} */ (autoStep(at(t, day))).slot;
  assert.equal(slot('15:00'), slot('15:04'));
  assert.notEqual(slot('15:04'), slot('15:05'));
  const order = ['15:00', '15:05', '15:30', '15:55'].map((t) => slot(t));
  assert.deepEqual([...order].sort(), order);
  assert.ok(slot('15:55') < slot('15:00', '2026-12-15'));
  assert.ok(slot('15:00', '2026-12-20') > '2026-12-19T19:t', 'sorts after the old slots');
  assert.equal(stepTimes().length, 12);
  assert.equal(stepTimes()[0], '15:00');
});

test('auto "I know them": up to 10 a step until the day has 100', () => {
  const b = autoStep(at('15:10'));
  assert.equal(howMany(b, 0), 10);
  assert.equal(howMany(b, 95), 5);
  assert.equal(howMany(b, 100), 0);
  assert.equal(howMany(b, 120), 0);
  assert.equal(howMany(autoStep(at('16:00')), 0), 0);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('auto "I know them" sends as the bot, off by default, counts only its own, tops up', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  // Its own database: this test sends many first texts and fills Call today's top, which would
  // move the counts other test files read from the shared test database at the same moment.
  const { default: postgres } = await import('postgres');
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  const dbName = `autoknow_${Date.now()}`;
  await admin.unsafe(`create database ${dbName}`);
  const own = new URL(url);
  own.pathname = `/${dbName}`;
  process.env.DATABASE_URL = own.toString();
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { autoKnowStep, setAutoKnow, autoSentSince } = await import('../lib/autoKnow.js');
  const { knowThem } = await import('../lib/knowThem.js');
  await ensureSchema();
  const tag = `autoknow-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  const sent = [];
  let sids = 0; // never reused, also after `sent` is emptied
  const send = async (/** @type {string} */ to, /** @type {string} */ body, /** @type {any} */ _post, /** @type {string[]} */ pictures) => {
    sent.push({ to, body, pictures });
    return { sid: `SM${tag}${++sids}`, status: 'queued' };
  };
  const day = '2026-12-14';
  try {
    await sql`delete from bot_settings where key in ('auto_know', 'auto_know_slot', 'test_phones', 'first_text_cap')`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    const uniq = Array.from({ length: 14 }, (_, i) => `6025${end}${String(i).padStart(3, '0')}`);
    const ids = [];
    for (const [i, p] of uniq.entries()) {
      const [row] = await sql`insert into leads (page_id, business, kind, phone, status, local_number, lazy_score)
        values (${`${tag}-${i}`}, ${`Fence Co ${i}`}, 'call', ${p}, 'new', true, ${1000000 - i}) returning id`;
      ids.push(row.id);
    }
    // The Facebook ad campaign (Thomas, 2026-12-13): a saved picture of each lead's own ad.
    await sql`insert into lead_pictures (lead_id, media_type, data) select unnest(${ids}::bigint[]), 'image/jpeg', ${Buffer.from([0xff, 0xd8, 0xff])}`;
    // The best-ranked lead of all, but with no picture of its ad: passed over, nothing sent to it.
    const [bare] = await sql`insert into leads (page_id, business, kind, phone, status, local_number, lazy_score)
      values (${`${tag}-bare`}, 'No Picture Co', 'call', ${`6025${end}099`}, 'new', true, 2000000) returning id`;
    ids.push(bare.id);
    uniq.push(`6025${end}099`);
    // A Craigslist lead with no picture (Facebook Campaign 2.0, Thomas 2026-12-14): still taken, text only.
    const [cl] = await sql`insert into leads (page_id, business, kind, phone, status, local_number, lazy_score, source)
      values (${`cl:${tag}`}, 'Tile Install Pro', 'call', ${`6025${end}098`}, 'new', true, 1, 'craigslist') returning id`;
    uniq.push(`6025${end}098`);
    await sql`insert into dnc_checks (phone, listed) select unnest(${uniq}::text[]), false on conflict (phone) do update set listed = false, checked_at = now()`;
    // The line check is a paid Twilio lookup: these numbers are known cell phones.
    await sql`insert into line_checks (phone, line_type) select unnest(${uniq}::text[]), 'mobile' on conflict (phone) do update set line_type = 'mobile'`;

    // Off as shipped: nothing is sent.
    const off = await autoKnowStep({ now: new Date(`${day}T15:00:05-07:00`), send });
    assert.equal(off.on, false);
    assert.equal(sent.length, 0);

    await setAutoKnow(true, 'test');
    // A person's tap before the batch does not count toward the bot's 10.
    await knowThem(ids[13], 'Thomas Wright', { now: new Date(`${day}T15:00:00-07:00`), send });
    sent.length = 0;
    // 3:00 PM: a step sends 10 at once, starting with the top lead (as on Call today).
    const r1 = await autoKnowStep({ now: new Date(`${day}T15:00:05-07:00`), send });
    assert.equal(r1.sent, 10);
    assert.equal(r1.window_sent, 10);
    assert.equal(sent[0].to, uniq[0]);
    assert.equal(sent[0].body, 'Hey, is this your facebook ad?');
    assert.match(sent[0].pictures[0], /\/api\/adpic\/[0-9a-f]{32}$/);
    const [{ campaign }] = await sql`select campaign from leads where id = ${ids[0]}`;
    assert.equal(campaign, 'fbad5');
    const [act] = await sql`select by from activities where lead_id = ${ids[0]} and outcome = 'know_them'`;
    assert.match(act.by, /^Bot/);
    const [t] = await sql`select sent_by from texts where lead_id = ${ids[0]}`;
    assert.match(t.sent_by, /^Bot/);
    const [lead] = await sql`select owner from leads where id = ${ids[0]}`;
    assert.equal(lead.owner, null);
    assert.equal(await autoSentSince(new Date(`${day}T15:00:00-07:00`)), 10);
    // A second knock in the same step (a doubled job) sends nothing more.
    assert.equal((await autoKnowStep({ now: new Date(`${day}T15:04:00-07:00`), send })).sent, 0);
    assert.equal(sent.length, 10);
    // The day's first-text limit stops it.
    await sql`insert into bot_settings (key, value) values ('first_text_cap', '1') on conflict (key) do update set value = '1'`;
    const capped = await autoKnowStep({ now: new Date(`${day}T15:05:05-07:00`), send });
    assert.equal(capped.capped, true);
    assert.equal(capped.sent, 0);
    // The lead with no picture of its ad never got a text.
    assert.ok(!sent.some((x) => x.to === `6025${end}099`));
    // Once the Facebook leads are used up, the Craigslist lead is next: its own question, no picture.
    await sql`delete from bot_settings where key = 'first_text_cap'`;
    await sql`update leads set status = 'contacted' where id = any(${ids}::bigint[])`;
    assert.equal((await autoKnowStep({ now: new Date(`${day}T15:10:05-07:00`), send })).sent, 1);
    const last = sent[sent.length - 1];
    assert.equal(last.to, `6025${end}098`);
    assert.equal(last.body, 'Hey, do you have an ad on Craigslist?'); // no picture of the ad to send (Thomas, 2026-12-16)
    assert.equal((last.pictures || []).length, 0);
    const [clRow] = await sql`select campaign from leads where id = ${cl.id}`;
    assert.equal(clRow.campaign, 'fbad5');
    // Paused with the switch: nothing.
    await setAutoKnow(false, 'test');
    assert.equal((await autoKnowStep({ now: new Date(`${day}T15:15:05-07:00`), send })).on, false);
  } finally {
    await sql.end();
    await admin.unsafe(`drop database if exists ${dbName} with (force)`);
    await admin.end();
  }
});
