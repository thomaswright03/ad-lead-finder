import assert from 'node:assert/strict';
import { test } from 'node:test';

// Facebook Campaign 6.0 (Thomas, 2026-12-31): text 1 as in 5.0; a yes gets three sample flyers with his recorded
// voice message in front, in one text. Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('Facebook Campaign 6.0: the voice message goes in front of their three sample flyers', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { sendQueued } = await import('../lib/bot.js');
  const { recordDelivery } = await import('../lib/textDelivery.js');
  const { AD3_SAMPLES_TEXT, AD3_SAMPLES_TEXT_ES } = await import('../lib/consentWords.js');
  await ensureSchema();
  const tag = `fbad6-${Date.now()}`;
  const end = String(Date.now()).slice(-3);
  /** @type {{ body: string, pictures?: string[] }[]} */
  const sent = [];
  let refuse = false; // the phone company refuses a text with the recording in it
  const send = async (/** @type {string} */ _to, /** @type {string} */ body, /** @type {any} */ _post, /** @type {string[]} */ pictures) => {
    if (refuse && pictures?.some((p) => p.endsWith('.mp3'))) throw new Error('media refused');
    sent.push({ body, pictures });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  /** @type {number[]} */
  const ids = [];
  const start = async (/** @type {number} */ i) => {
    const phone = `602587${end}${i}`;
    const [row] =
      await sql`insert into leads (page_id, business, kind, phone, status, source) values (${`gm:${tag}${i}`}, 'Desert Fence', 'call', ${phone}, 'new', 'maps') returning id`;
    ids.push(row.id);
    await sql`insert into dnc_checks (phone, listed) values (${phone}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(row.id, 'Thomas Wright', { now: NOON, send, campaign: 'fbad6' }), { ok: true, sent: true });
    return { id: row.id, phone };
  };
  const says = async (/** @type {{ id: number, phone: string }} */ { id, phone }, /** @type {string} */ body) => {
    const [lead] = await sql`select * from leads where id = ${id}`;
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', ${body}) returning id`;
    return handleInbound({ lead, phone, body, textId, send });
  };
  try {
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off'), ('mode', 'on') on conflict (key) do update set value = excluded.value`;
    const a = await start(1);
    assert.equal(sent[0].body, 'Hey, is this your Google Maps ad?');
    assert.equal((await sql`select campaign from leads where id = ${a.id}`)[0].campaign, 'fbad6');
    await says(a, 'Yes');
    assert.equal(sent.length, 1); // nothing goes back until the three are ready
    assert.equal((await sql`select 1 from sample_jobs where lead_id = ${a.id}`).length, 1);

    const ready = async (/** @type {{ id: number }} */ { id }, /** @type {string} */ body) => {
      for (const n of [1, 2, 3]) await sql`insert into sample_flyers (lead_id, n, media_type, data) values (${id}, ${n}, 'video/mp4', ${Buffer.from('x')})`;
      await sql`insert into bot_drafts (lead_id, kind, body, status, after) values (${id}, 'samples', ${body}, 'queued', ${sql.json({ sampleFlyers: true })})`;
      await sendQueued(send, 0);
      return sent[sent.length - 1];
    };
    const voice = /^https:\/\/.+\/examples\/voice-1\.mp3$/;
    const one = await ready(a, AD3_SAMPLES_TEXT);
    assert.equal(sent.length, 2);
    assert.equal(one.body, AD3_SAMPLES_TEXT);
    assert.equal(one.pictures?.length, 4);
    assert.match(String(one.pictures?.[0]), voice);
    assert.ok(one.pictures?.slice(1).every((p) => p.includes('/api/sample/')));

    // The phone company refuses the recording: their three go at once without it, and the lead's history says so.
    const b = await start(2);
    await says(b, 'Yes');
    refuse = true;
    const two = await ready(b, AD3_SAMPLES_TEXT);
    refuse = false;
    assert.deepEqual([two.body, two.pictures?.length], [AD3_SAMPLES_TEXT, 3]);
    const [kept] = await sql`select pictures from texts where lead_id = ${b.id} and direction = 'out' order by id desc limit 1`;
    assert.equal(kept.pictures.length, 3);
    assert.ok((await sql`select 1 from activities where lead_id = ${b.id} and notes like '%voice message could not be sent%'`).length);

    // A Spanish conversation: the recording is in English, so the three go without it.
    const c = await start(3);
    await says(c, 'Yes');
    assert.equal((await ready(c, AD3_SAMPLES_TEXT_ES)).pictures?.length, 3);

    // The text with the recording was lost later: a person gets the lead only when sending the three without it fails too.
    process.env.TWILIO_ACCOUNT_SID = '';
    await recordDelivery({ sid: `SM${tag}2`, status: 'undelivered', code: '30019' });
    process.env.TWILIO_ACCOUNT_SID = 'test-not-real';
    assert.ok((await sql`select 1 from lead_tags where lead_id = ${a.id} and tag = 'ai-needs-human'`).length);
  } finally {
    for (const id of ids) {
      for (const t of ['bot_drafts', 'text_consents', 'texts', 'activities', 'lead_tags', 'sample_jobs', 'sample_flyers']) await sql`delete from ${sql(t)} where lead_id = ${id}`;
      await sql`delete from leads where id = ${id}`;
    }
  }
});
