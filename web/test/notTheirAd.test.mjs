import test from 'node:test';
import assert from 'node:assert/strict';
import { explicitInterest } from '../lib/consentWords.js';

// Elite Handyman, 2026-12-16: texted "Hey, is this your facebook ad?", said "Not me", asked "Who is this", then
// "Gotcha" and was sent the three SAMPLE flyers. After "not my ad" only an explicit yes or a buying question counts.
// The second test needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('explicitInterest: neutral replies are not a yes, a plain yes or a buying question is', () => {
  for (const s of ['Gotcha', 'Who is this', 'ok', 'k', 'Okay', 'thanks', 'Not me', 'I see', 'lol', 'Got it']) assert.ok(!explicitInterest(s), s);
  for (const s of ['Yes', 'yeah sure', 'Send them over', 'How much is it?', 'Show me', "I'm interested", 'Sí, claro', 'What do you make?']) assert.ok(explicitInterest(s), s);
});

test('after "not me", "who is this" and "gotcha" send nothing and ask for no samples; a real yes still does', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { applyReadings, handleInbound, NOT_THEM_TEXT } = await import('../lib/inbound.js');
  const { tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  const stamp = String(Date.now()).slice(-4);
  const ASK = 'Hey, is this your facebook ad?';
  const sent = [];
  const send = async (/** @type {string} */ to, /** @type {string} */ body) => {
    sent.push({ to, body });
    return { sid: `SMnotad${stamp}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  const phones = [];
  const asked = async (/** @type {number} */ n, /** @type {string} */ business) => {
    const phone = `48078${n}${stamp}`;
    const [{ id }] =
      await sql`insert into leads (page_id, business, kind, phone, status, campaign) values (${`notad-${n}-${stamp}`}, ${business}, 'message', ${phone}, 'messaged', 'fbad3') returning id`;
    ids.push(id);
    phones.push(phone);
    await sql`delete from text_consents where phone = ${phone}`;
    await sql`insert into text_consents (phone, lead_id, wording, asked_by, intro) values (${phone}, ${id}, ${ASK}, 'Thomas Wright', true)`;
    await sql`insert into texts (lead_id, phone, direction, body, status) values (${id}, ${phone}, 'out', ${ASK}, 'delivered')`;
    const [lead] = await sql`select * from leads where id = ${id}`;
    const reply = async (/** @type {string} */ body) => {
      const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${phone}, 'in', ${body}) returning id`;
      return handleInbound({ lead, phone, body, textId, send });
    };
    const samples = async () => (await sql`select 1 from sample_jobs where lead_id = ${id}`).length;
    return { id, phone, reply, samples };
  };
  try {
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    const lead = await asked(1, 'Elite Handyman');
    await lead.reply('Not me');
    await sql`update text_consents set reading = 'not_them' where phone = ${lead.phone}`;
    await applyReadings({ send, phone: lead.phone });
    assert.equal(sent.at(-1).body, NOT_THEM_TEXT);
    assert.ok((await tagsOf(lead.id)).includes('ai-not-their-ad'));
    // "Who is this" is read and answered as before, but is not a yes.
    assert.equal(await lead.reply('Who is this'), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${lead.phone}`;
    const before = sent.length;
    await applyReadings({ send, phone: lead.phone });
    assert.equal(sent.length, before, 'nothing is sent for "who is this" read as them');
    assert.equal(await lead.samples(), 0);
    // "Gotcha": read as them again, still nothing, still no samples.
    assert.equal(await lead.reply('Gotcha'), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${lead.phone}`;
    await applyReadings({ send, phone: lead.phone });
    assert.equal(sent.length, before);
    assert.equal(await lead.samples(), 0, 'no sample flyers after "not me", "who is this", "gotcha"');
    const [{ yes_at: still }] = await sql`select yes_at from text_consents where phone = ${lead.phone}`;
    assert.equal(still, null, 'no permission was recorded from a neutral reply');
    // A plain "Yes it is" afterwards is explicit and opens the conversation.
    assert.equal(await lead.reply('Yes it is actually'), 'reading_answer');
    await sql`update text_consents set reading = 'them' where phone = ${lead.phone}`;
    await applyReadings({ send, phone: lead.phone });
    assert.equal(await lead.samples(), 1, 'an explicit yes still asks for the samples');
  } finally {
    for (const id of ids) await sql`delete from leads where id = ${id}`;
    for (const phone of phones) await sql`delete from text_consents where phone = ${phone}`;
    await sql.end?.();
  }
});
