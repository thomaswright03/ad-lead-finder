// The 12-15 bot review (Thomas agreed to all nine fixes): buying signs, questions in a Campaign 3.0 yes,
// "what's your name", "Hi"/"Why" as a first answer, and the auto sender's not-for-us list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buyingSign } from '../lib/buyingSign.js';
import { asksWhatWeWant, asksWhoThisIs, CONFUSED } from '../lib/consentWords.js';

test('real buying signs from 12-15 are spotted, and a no is not one', () => {
  for (const t of [
    'How much ? And what else you do?',
    'How do you work ?',
    'I like the first one',
    'I really like #2.',
    'Cuánto cobras por tus servicios?',
    'Can I see it first',
    'Show me the first one',
    'd1windowtintllc@gmail.com',
    'Can you accept payment through zelle',
  ])
    assert.ok(buyingSign(t), t);
  for (const t of ['No thanks', 'Yes', 'I appreciate it man. Thank you', "I'm good , I'll pass", 'No thanks, the price is too high', 'Stop', 'Who is this?'])
    assert.equal(buyingSign(t), '', t);
});

test('a yes that asks what we want gets the one plain line; "what\'s your name" is a who', () => {
  for (const t of [
    'Yes! How can I help you',
    'Do you need service ?',
    'Hi yes it is Are you looking to buy ?',
    'Yes it is. Why do you ask?',
    'Si como le puedo ayudar?',
    'Hello, yes it is! How can I help you?',
  ])
    assert.ok(asksWhatWeWant(t), t);
  for (const t of ['Yes', 'Yes it is', "Yes that's us", 'Hi there, yes!']) assert.ok(!asksWhatWeWant(t), t);
  assert.ok(asksWhoThisIs("Yes of course I would love to help what's your name"));
  assert.ok(!asksWhoThisIs('Yes it is'));
});

test('"Hi", "Why" and "Looks good?" get the one re-ask', () => {
  for (const t of ['Hi', 'Why', 'Looks good?', '?', 'huh']) assert.ok(CONFUSED.test(t), t);
  for (const t of ['Hi yes', 'Yes', 'ok']) assert.ok(!CONFUSED.test(t), t);
});

test('the auto sender passes over realtors, massage and marketing', async () => {
  // Imported here so the database client is not made before the DB test sets its address.
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { NOT_FOR_US } = await import('../lib/autoKnow.js');
  for (const t of ['Heather Saline, AZ Realtor Limitless Real Estate', 'Cedar & Silk Massage', 'Tucson Web Design & SEO']) assert.ok(NOT_FOR_US.test(t), t);
  for (const t of ['Murray Window Cleaning', 'Kristas kare', 'Smart energy electric']) assert.ok(!NOT_FOR_US.test(t), t);
});

const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('Campaign 3.0: "How can I help you?" gets the one plain line, and "How much?" marks them Ready to buy', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { handleInbound, applyReadings } = await import('../lib/inbound.js');
  const { AD3_NOT_A_CUSTOMER } = await import('../lib/consentWords.js');
  await ensureSchema();
  const tag = `review-${Date.now()}`;
  const phone = `602589${String(Date.now()).slice(-4)}`;
  const sent = [];
  const send = async (/** @type {string} */ to, /** @type {string} */ body) => {
    sent.push({ to, body });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  let id = 0;
  try {
    await sql`delete from bot_settings where key = 'test_phones'`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    [{ id }] =
      await sql`insert into leads (page_id, business, kind, phone, status, source) values (${`cl:${tag}`}, 'Pool Deck Resurfacing', 'call', ${phone}, 'new', 'craigslist') returning id`;
    await sql`insert into dnc_checks (phone, listed) values (${phone}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(id, 'Thomas Wright', { now: NOON, send, campaign: 'fbad3' }), { ok: true, sent: true });
    const said = 'Hello, yes it is! How can I help you?';
    const [lead] = await sql`select * from leads where id = ${id}`;
    const [{ id: t1 }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', ${said}) returning id`;
    assert.equal(await handleInbound({ lead, phone, body: said, textId: t1, send }), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${phone}`;
    await applyReadings({ send, phone });
    assert.equal(sent[sent.length - 1].body, AD3_NOT_A_CUSTOMER);

    const [again] = await sql`select * from leads where id = ${id}`;
    const [{ id: t2 }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', 'How much?') returning id`;
    await handleInbound({ lead: again, phone, body: 'How much?', textId: t2, send });
    assert.ok((await sql`select 1 from lead_tags where lead_id = ${id} and tag = 'ai-buying-sign'`).length);
  } finally {
    await sql`delete from text_consents where phone = ${phone}`;
    await sql`delete from texts where phone = ${phone}`;
    await sql`delete from sample_jobs where lead_id = ${id}`;
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});
