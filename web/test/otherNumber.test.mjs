// A business that answers our first text from ANOTHER number (Thomas, 2026-12-11): we texted
// Back2Basics Outdoor Adventures at one number and Suzie answered "yes this is Back2Basics" from
// another; Service King LLC's texting system answered from a third. Both showed as "Not a lead" with
// none of our texts. Now a reply that names a business we just texted goes in that lead's conversation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { nameKeys, namesBusiness, pickLead } from '../lib/otherNumberRules.js';

test('a reply names the business: whole name, first two words, or a long uncommon first word', () => {
  assert.ok(namesBusiness('Hello and yes this is Back2Basics. How can I help? Suzie', 'Back2Basics Outdoor Adventures'));
  assert.ok(namesBusiness('Thanks for contacting Service King LLC. We will get back to you as soon as possible!', 'Service King LLC'));
  assert.ok(namesBusiness('yes this is desert pro', 'Desert Pro'));
  assert.ok(namesBusiness('Techos Garcia, digame', 'Techos García LLC'));
  // A common first word alone is not enough, and nor is a short name.
  assert.ok(!namesBusiness('Thanks for contacting our service team', 'Service King LLC'));
  assert.ok(!namesBusiness('Premier customer care here', 'Premier Window Cleaning'));
  assert.deepEqual(nameKeys('ABC'), []);
  assert.ok(!namesBusiness('', 'Service King LLC'));
});

test('only one lead may match: two named leads, or none, is no match', () => {
  const leads = [
    { id: 1, business: 'Service King LLC' },
    { id: 2, business: 'Back2Basics Outdoor Adventures' },
    { id: 3, business: 'Lyons Roofing' },
  ];
  assert.equal(pickLead('yes this is Back2Basics', leads)?.id, 2);
  assert.equal(pickLead('who is this?', leads), null);
  assert.equal(pickLead('Service King and Lyons Roofing both here', leads), null);
  // The same lead found twice (two of our texts) is still one lead.
  assert.equal(pickLead('Service King here', [leads[0], leads[0]])?.id, 1);
});

const url = process.env.TEST_DATABASE_URL;
const NOON = new Date('2026-12-11T19:00:00Z'); // noon in Phoenix

test('a reply from another number lands in the lead\'s conversation and the "I know them" flow carries on', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.TWILIO_ACCOUNT_SID = 'test-not-real';
  process.env.TWILIO_FROM = 'test-not-real';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TEXT_WEBHOOK_URL = 'https://calls.example/api/twilio/sms';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { knowThem } = await import('../lib/knowThem.js');
  const { fromOtherNumber, leadForStranger } = await import('../lib/otherNumber.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const sms = await import('../app/api/twilio/sms/route.js');
  await ensureSchema();
  const tag = `other-${Date.now()}`;
  const end = String(Date.now()).slice(-4);
  const ours = `928223${end}`; // the lead's number, which we text
  const suzie = `928925${end}`; // the number that answers
  const king = `480680${end}`;
  const kingSystem = `480681${end}`;
  const sent = [];
  const send = async (to, body) => {
    sent.push({ to, body });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const text = (from, body, sid) => {
    const fields = { From: `+1${from}`, Body: body, MessageSid: sid, NumMedia: '0' };
    const data = Object.keys(fields)
      .sort()
      .reduce((s, k) => s + k + fields[k], process.env.TEXT_WEBHOOK_URL);
    const signature = createHmac('sha1', 'tok').update(data).digest('base64');
    return sms.POST(new Request('http://localhost/api/twilio/sms', { method: 'POST', body: new URLSearchParams(fields), headers: { 'x-twilio-signature': signature } }));
  };
  const ids = [];
  try {
    await sql`delete from bot_settings where key in ('test_phones', 'intro_first_text')`;
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status) values (${tag}, 'Back2Basics Outdoor Adventures', 'call', ${ours}, 'new') returning id`;
    const [{ id: kingId }] = await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-k`}, 'Service King LLC', 'call', ${king}, 'new') returning id`;
    ids.push(id, kingId);
    for (const p of [ours, king]) await sql`insert into dnc_checks (phone, listed) values (${p}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    assert.deepEqual(await knowThem(id, 'Thomas Wright', { now: NOON, send }), { ok: true, sent: true });
    assert.equal(sent[0].to, ours);

    // Suzie answers from her own phone: saved in Back2Basics' conversation, under the number we texted.
    assert.equal((await text(suzie, 'Hello and yes this is Back2Basics. How can I help? Suzie', `SM${tag}in1`)).status, 200);
    const convo = await sql`select direction, phone, from_phone, lead_id from texts where phone = ${ours} order by created_at, id`;
    assert.deepEqual(
      convo.map((t) => [t.direction, t.from_phone, Number(t.lead_id)]),
      [
        ['out', null, Number(id)],
        ['in', suzie, Number(id)],
      ],
    );
    assert.equal((await sql`select count(*)::int n from texts where phone = ${suzie}`)[0].n, 0, 'no "Not a lead" conversation');
    // It is read as their answer to "Is this ...?", exactly as if it came from the number we texted.
    const [consent] = await sql`select reading from text_consents where phone = ${ours}`;
    assert.equal(consent.reading, 'pending');
    const notes = await sql`select notes from activities where lead_id = ${id} and outcome = 'note'`;
    assert.ok(notes.some((n) => /another number, \(928\) 925-/.test(n.notes)));

    // A text that names no business we texted is still not a lead's.
    await text(`602555${end}`, 'who is this?', `SM${tag}in2`);
    const [stranger] = await sql`select lead_id from texts where sid = ${`SM${tag}in2`}`;
    assert.equal(stranger.lead_id, null);

    // STOP from the other number stops texts to both numbers.
    await sql`insert into texts (lead_id, phone, direction, body, sent_by) values (${kingId}, ${king}, 'out', 'Is this service king?', 'Thomas')`;
    const body = 'This is Service King, please stop texting us';
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, from_phone, direction, body) values (${kingId}, ${king}, ${kingSystem}, 'in', ${body}) returning id`;
    const [kingLead] = await sql`select * from leads where id = ${kingId}`;
    await fromOtherNumber(kingLead, kingSystem, body);
    await handleInbound({ lead: kingLead, phone: king, body, textId, send, from: kingSystem });
    assert.equal((await sql`select 1 from text_optouts where phone = ${kingSystem}`).length, 1);
    assert.equal((await sql`select 1 from text_optouts where phone = ${king}`).length, 1);
    assert.equal((await sql`select 1 from lead_tags where lead_id = ${kingId} and tag = 'ai-opted-out'`).length, 1);

    // A reply saved before this fix ("Not a lead") is found for the owner's Move button.
    const old = `480682${end}`;
    await sql`insert into texts (phone, direction, body) values (${old}, 'in', 'Thanks for contacting Service King LLC. We will get back to you!')`;
    assert.equal(Number((await leadForStranger(old))?.id), Number(kingId));
  } finally {
    for (const p of [ours, suzie, king, kingSystem, `480682${end}`, `602555${end}`]) {
      await sql`delete from texts where phone = ${p}`;
      await sql`delete from text_optouts where phone = ${p}`;
      await sql`delete from text_consents where phone = ${p}`;
      await sql`delete from no_contact where phone = ${p}`;
    }
    for (const i of ids) await sql`delete from leads where id = ${i}`;
    await sql.end();
  }
});
