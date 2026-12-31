import assert from 'node:assert/strict';
import { test } from 'node:test';

// Facebook Campaign 3.0 (Thomas, 2026-12-14): text 1 as in 2.0; on a yes, "Give me a few minutes, I'm making
// something for you." and a job for their three sample flyers (leadfinder/samples.py makes them and queues the
// text that carries them); that text goes out with the three; its own funnel. Needs a throwaway Postgres
// (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('Facebook Campaign 3.0: their yes gets no text back, a sample job, then their three stamped flyers', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { sendQueued } = await import('../lib/bot.js');
  const { textSteps } = await import('../lib/textSteps.js');
  const { AD3_SAMPLES_TEXT } = await import('../lib/consentWords.js');
  const { GET } = await import('../app/api/sample/[token]/route.js');
  await ensureSchema();
  const tag = `fbad3-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  const phones = [`602588${end}1`, `602588${end}2`, `602588${end}3`];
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
    for (const [i, [page, business, source]] of [
      [`${tag}-fb`, 'Sunny Pools LLC', null],
      [`cl:${tag}`, 'Tile Install Pro', 'craigslist'],
      [`gm:${tag}`, 'Desert Fence Repair LLC', 'maps'],
    ].entries()) {
      const [row] =
        await sql`insert into leads (page_id, business, kind, phone, status, source) values (${page}, ${business}, 'call', ${phones[i]}, 'new', ${source}) returning id`;
      ids.push(row.id);
    }
    const [fb, cl, gm] = ids;
    await sql`insert into dnc_checks (phone, listed) values ${sql(phones.map((p) => [p, false]))} on conflict (phone) do update set listed = false, checked_at = now()`;
    await sql`insert into lead_pictures (lead_id, media_type, data) values (${fb}, 'image/jpeg', ${Buffer.from([0xff, 0xd8, 0xff])})`;

    // Text 1: the same as 2.0, marked fbad3.
    assert.deepEqual(await knowThem(fb, 'Thomas Wright', { now: NOON, send, campaign: 'fbad3' }), { ok: true, sent: true });
    assert.equal(sent[0].body, 'Hey, is this your facebook ad?');
    assert.match(sent[0].pictures[0], /\/api\/adpic\/[0-9a-f]{32}$/);
    assert.equal((await sql`select campaign from leads where id = ${fb}`)[0].campaign, 'fbad3');
    assert.deepEqual(await knowThem(cl, 'Thomas Wright', { now: NOON, send, campaign: 'fbad3' }), { ok: true, sent: true });
    assert.equal(sent[1].body, 'Hey, do you have an ad on Craigslist?'); // no picture of the ad to send (Thomas, 2026-12-16)

    // "Yes": nothing texted back (Thomas, 2026-12-14 7:13 PM), and one job for their three (a second yes adds no second job).
    const [lead] = await sql`select * from leads where id = ${fb}`;
    const [{ id: yes }] = await sql`insert into texts (lead_id, phone, direction, body) values (${fb}, ${phones[0]}, 'in', 'Yes') returning id`;
    await handleInbound({ lead, phone: phones[0], body: 'Yes', textId: yes, send });
    assert.equal(sent.length, 2);
    const jobs = await sql`select status from sample_jobs where lead_id = ${fb}`;
    assert.deepEqual(
      jobs.map((/** @type {any} */ j) => j.status),
      ['waiting'],
    );

    // Before they are made, no sample is served.
    const get = (/** @type {string} */ t) => GET(new Request(`https://x/api/sample/${t}`), { params: Promise.resolve({ token: t }) });
    assert.equal((await get('a'.repeat(32))).status, 404);

    // The sample run made the three and queued the text (leadfinder/samples.py does exactly this).
    const mp4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
    for (const n of [1, 2, 3]) await sql`insert into sample_flyers (lead_id, n, media_type, data) values (${fb}, ${n}, 'video/mp4', ${mp4})`;
    await sql`insert into bot_drafts (lead_id, kind, body, status, after) values (${fb}, 'samples', ${AD3_SAMPLES_TEXT}, 'queued', ${sql.json({ sampleFlyers: true })})`;
    // They texted meanwhile: the three still go (they are waiting for them).
    await sql`insert into texts (lead_id, phone, direction, body) values (${fb}, ${phones[0]}, 'in', 'cool thanks')`;
    await sendQueued(send, 0);
    const last = sent[sent.length - 1];
    assert.equal(last.body, AD3_SAMPLES_TEXT);
    assert.equal(last.pictures.length, 3);
    const tokens = (await sql`select token from sample_flyers where lead_id = ${fb} order by n`).map((/** @type {any} */ r) => String(r.token));
    assert.deepEqual(
      last.pictures.map((/** @type {string} */ p) => p.split('/').pop()),
      tokens,
    );
    // Twilio fetches each by its token, only for a lead in this campaign.
    const pic = await get(tokens[0]);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'video/mp4');
    assert.deepEqual([...new Uint8Array(await pic.arrayBuffer())], [...mp4]);
    // iPhone Safari (Locks & Keys, 2026-12-15) asks for byte ranges and plays nothing without them.
    assert.equal(pic.headers.get('accept-ranges'), 'bytes');
    const probe = await GET(new Request(`https://x/api/sample/${tokens[0]}`, { headers: { range: 'bytes=0-1' } }), { params: Promise.resolve({ token: tokens[0] }) });
    assert.equal(probe.status, 206);
    assert.equal(probe.headers.get('content-range'), `bytes 0-1/${mp4.length}`);
    assert.deepEqual([...new Uint8Array(await probe.arrayBuffer())], [0, 0]);
    const tail = await GET(new Request(`https://x/api/sample/${tokens[0]}`, { headers: { range: 'bytes=4-' } }), { params: Promise.resolve({ token: tokens[0] }) });
    assert.equal(tail.status, 206);
    assert.deepEqual([...new Uint8Array(await tail.arrayBuffer())], [0x66, 0x74, 0x79, 0x70]);
    await sql`update leads set campaign = 'fbad2' where id = ${fb}`;
    assert.equal((await get(tokens[0])).status, 404);
    await sql`update leads set campaign = 'fbad3' where id = ${fb}`;

    // A late samples text (held, then sent again by the bot) waits for their texting hours (Thomas,
    // 2026-12-15: five went out at 11:43 PM). An ordinary one answers them, so it goes at any hour.
    {
      const { textingHours } = await import('../lib/hours.js');
      const [d] =
        await sql`insert into bot_drafts (lead_id, kind, body, status, after) values (${fb}, 'samples', ${AD3_SAMPLES_TEXT}, 'queued', ${sql.json({ sampleFlyers: true, late: true })}) returning id`;
      const before = sent.length;
      await sendQueued(send, 0);
      const open = textingHours(new Date(), phones[0]);
      assert.equal(sent.length, before + (open ? 1 : 0));
      assert.equal((await sql`select status from bot_drafts where id = ${d.id}`)[0].status, open ? 'sent' : 'queued');
      await sql`delete from bot_drafts where id = ${d.id} and status = 'queued'`;
    }

    // They said no (the bot closed it) or stop while a second set was being made: it is never sent
    // (Thomas, 2026-12-14 7:46 PM), and a too-big set's words never go alone.
    for (const tag of ['ai-closed', 'ai-opted-out']) {
      const [d] =
        await sql`insert into bot_drafts (lead_id, kind, body, status, after) values (${fb}, 'samples', ${AD3_SAMPLES_TEXT}, 'queued', ${sql.json({ sampleFlyers: true })}) returning id`;
      await sql`insert into lead_tags (lead_id, tag, added_by) values (${fb}, ${tag}, 'test')`;
      const before = sent.length;
      await sendQueued(send, 0);
      assert.equal(sent.length, before);
      assert.equal((await sql`select status from bot_drafts where id = ${d.id}`)[0].status, 'dismissed');
      await sql`delete from lead_tags where lead_id = ${fb} and tag = ${tag}`;
    }

    // Faithful Hands Garage Door Service (2026-12-15): "who is this" got nothing back, then the examples text.
    // Now their answer is read as a yes, they get who we are at once, and their three are still made.
    const [clLead] = await sql`select * from leads where id = ${cl}`;
    const [{ id: who }] = await sql`insert into texts (lead_id, phone, direction, body) values (${cl}, ${phones[1]}, 'in', 'who is this') returning id`;
    assert.equal(await handleInbound({ lead: clLead, phone: phones[1], body: 'who is this', textId: who, send }), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${phones[1]}`;
    const { applyReadings } = await import('../lib/inbound.js');
    const sentBefore = sent.length;
    await applyReadings({ send, phone: phones[1] });
    assert.equal(sent.length, sentBefore + 1);
    assert.equal(sent[sent.length - 1].body, "I'm Thomas, I make content for businesses.");
    assert.deepEqual(
      (await sql`select status from sample_jobs where lead_id = ${cl}`).map((/** @type {any} */ j) => j.status),
      ['waiting'],
    );

    // A Google Maps lead (Thomas, 2026-12-31): asked about its Google Maps ad, words only, and its yes gets the three too.
    assert.match((await knowThem(gm, 'Thomas Wright', { now: NOON, send, campaign: 'fbad' })).error, /Google Maps/);
    assert.deepEqual(await knowThem(gm, 'Thomas Wright', { now: NOON, send, campaign: 'fbad5' }), { ok: true, sent: true });
    assert.equal(sent[sent.length - 1].body, 'Hey, is this your Google Maps ad?');
    assert.ok(!sent[sent.length - 1].pictures?.length);
    const [gmLead] = await sql`select * from leads where id = ${gm}`;
    const [{ id: gmYes }] = await sql`insert into texts (lead_id, phone, direction, body) values (${gm}, ${phones[2]}, 'in', 'Yes') returning id`;
    await handleInbound({ lead: gmLead, phone: phones[2], body: 'Yes', textId: gmYes, send });
    assert.equal((await sql`select count(*)::int as n from sample_jobs where lead_id = ${gm}`)[0].n, 1);

    // Its own funnel: ask, their samples, then the order.
    const three = await textSteps(1, 'fbad3');
    assert.ok(three);
    assert.deepEqual(
      three.rows.map((/** @type {any} */ r) => r.key),
      ['ask', 'examples', 'work', 'email', 'pack'],
    );
    assert.ok(three.rows[1].reached >= 1);
  } finally {
    await sql`delete from text_consents where phone in ${sql(phones)}`;
    await sql`delete from texts where phone in ${sql(phones)}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql.end();
  }
});
