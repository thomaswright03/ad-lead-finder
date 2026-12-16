import assert from 'node:assert/strict';
import { test } from 'node:test';

// Facebook Campaign 2.0 (Thomas, 2026-12-14): text 1 as in the Facebook ad campaign (a Craigslist lead's
// names Craigslist); on a yes, his text 2 with ONE example video; its own funnel. Needs a throwaway
// Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('Facebook Campaign 2.0: their yes gets his text 2 with one example; Craigslist leads get their own question', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { textSteps } = await import('../lib/textSteps.js');
  const { AD2_OFFER_TEXT } = await import('../lib/consentWords.js');
  const { GET } = await import('../app/api/adpic/[token]/route.js');
  await ensureSchema();
  const tag = `fbad2-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  const phones = [`602577${end}1`, `602577${end}2`, `602577${end}3`, `602577${end}4`];
  const sent = [];
  const send = async (/** @type {string} */ to, /** @type {string} */ body, /** @type {any} */ _post, /** @type {string[]} */ pictures) => {
    sent.push({ to, body, pictures });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  try {
    await sql`delete from bot_settings where key = 'test_phones'`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    const rows = [
      [`${tag}-fb`, 'Sunny Pools LLC', null],
      [`cl:${tag}-1`, 'Tile Install Pro', 'craigslist'],
      [`cl:${tag}-2`, 'Handyman Joe', 'craigslist'],
      [`${tag}-bare`, 'No Picture Co', null],
    ];
    for (const [i, [page, business, source]] of rows.entries()) {
      const [row] =
        await sql`insert into leads (page_id, business, kind, phone, status, source) values (${page}, ${business}, 'call', ${phones[i]}, 'new', ${source}) returning id`;
      ids.push(row.id);
    }
    const [fb, cl, cl1, bare] = ids;
    await sql`insert into dnc_checks (phone, listed) values ${sql(phones.map((p) => [p, false]))} on conflict (phone) do update set listed = false, checked_at = now()`;
    await sql`insert into lead_pictures (lead_id, media_type, data) values (${fb}, 'image/jpeg', ${Buffer.from([0xff, 0xd8, 0xff])})`;

    // A Facebook lead: the same text 1 as the first campaign, with its ad picture, marked fbad2.
    assert.deepEqual(await knowThem(fb, 'Thomas Wright', { now: NOON, send, campaign: 'fbad2' }), { ok: true, sent: true });
    assert.equal(sent[0].body, 'Hey, is this your facebook ad?');
    assert.match(sent[0].pictures[0], /\/api\/adpic\/[0-9a-f]{32}$/);
    const [{ campaign }] = await sql`select campaign from leads where id = ${fb}`;
    assert.equal(campaign, 'fbad2');
    // Twilio can fetch the picture of a lead in this campaign too.
    const [{ token }] = await sql`select token from lead_pictures where lead_id = ${fb}`;
    assert.equal((await GET(new Request(`https://x/api/adpic/${token}`), { params: Promise.resolve({ token }) })).status, 200);

    // "Yes": his text 2, exactly, with ONE example (the Poster video).
    const [lead] = await sql`select * from leads where id = ${fb}`;
    const [{ id: yes }] = await sql`insert into texts (lead_id, phone, direction, body) values (${fb}, ${phones[0]}, 'in', 'Yes') returning id`;
    await handleInbound({ lead, phone: phones[0], body: 'Yes', textId: yes, send });
    assert.equal(sent[1].body, AD2_OFFER_TEXT);
    assert.equal(sent[1].pictures.length, 1);
    assert.match(sent[1].pictures[0], /\/examples\/intro-1\.mp4$/);
    // Their answer to the phone question goes to the bot, which takes the order.
    const [{ id: sure }] = await sql`insert into texts (lead_id, phone, direction, body) values (${fb}, ${phones[0]}, 'in', 'yes that works') returning id`;
    assert.equal(await handleInbound({ lead, phone: phones[0], body: 'yes that works', textId: sure, send }), 'bot_started');

    // A Craigslist lead with no ad picture: the question names Craigslist and goes alone.
    assert.deepEqual(await knowThem(cl, 'Thomas Wright', { now: NOON, send, campaign: 'fbad2' }), { ok: true, sent: true });
    assert.equal(sent[2].body, 'Hey, do you have an ad on Craigslist?'); // no picture of the ad to send (Thomas, 2026-12-16)
    assert.ok(!sent[2].pictures?.length);
    // The first Facebook ad campaign is not for Craigslist leads, and needs a picture for Facebook leads.
    assert.match((await knowThem(cl1, 'Thomas Wright', { now: NOON, send, campaign: 'fbad' })).error, /Craigslist/);
    assert.match((await knowThem(bare, 'Thomas Wright', { now: NOON, send, campaign: 'fbad2' })).error, /no picture/);
    assert.equal(sent.length, 3);

    // Its own funnel: the Facebook lead reached the example; the Craigslist lead is at text 1.
    const two = await textSteps(1, 'fbad2');
    assert.ok(two);
    const mine = await sql`select count(*)::int as n from leads where id in ${sql([fb, cl])} and campaign = 'fbad2'`;
    assert.equal(mine[0].n, 2);
    assert.deepEqual(
      two.rows.map((/** @type {any} */ r) => r.key),
      ['ask', 'examples', 'work', 'email', 'pack'],
    );
    assert.ok(two.rows[1].reached >= 1);
    assert.equal(two.campaign, 'fbad2');
  } finally {
    await sql`delete from text_consents where phone in ${sql(phones)}`;
    await sql`delete from texts where phone in ${sql(phones)}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});
