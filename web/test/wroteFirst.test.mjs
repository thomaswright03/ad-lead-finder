import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

// Thomas, 2026-12-14: "when somebody messages the bot first, it doesn't respond". A number we never
// texted gets nothing from the bot: no answer, no "reply YES" request, not even the stop confirmation.
// Its text is still saved, and a stop request is still recorded.
test('a business that texts us first gets no text from the bot; its stop request is still recorded', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { addTag, tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  const tag = `first-${Date.now()}`;
  const phone = `602555${String(Date.now()).slice(-4)}`;
  const other = `602556${String(Date.now()).slice(-4)}`;
  const sent = [];
  const send = async (to, body) => {
    sent.push({ to, body });
    return { sid: `SM${tag}${sent.length}`, status: 'queued' };
  };
  const ids = [];
  try {
    await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
    await sql`insert into bot_settings (key, value) values ('mode', 'on') on conflict (key) do update set value = 'on'`;
    const make = async (name, ph) => {
      const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status) values (${`${tag}-${ph}`}, ${name}, 'call', ${ph}, 'new') returning id`;
      ids.push(id);
      await addTag(id, 'ai-outreach-eligible'); // said yes on a call, say, but never texted yet
      const [lead] = await sql`select * from leads where id = ${id}`;
      return async (/** @type {string} */ body) => {
        const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${id}, ${ph}, 'in', ${body}) returning id`;
        return handleInbound({ lead, phone: ph, body, textId, send });
      };
    };

    const ace = await make('Ace Fence', phone);
    assert.equal(await ace('Hi, saw your number, can you make me an ad?'), 'wrote_first');
    assert.equal(await ace('hello?'), 'wrote_first');
    assert.equal(sent.length, 0, 'the bot answers nothing');
    const notes = await sql`select notes from activities where lead_id = ${ids[0]} and outcome = 'note' and notes like 'They texted us first%'`;
    assert.equal(notes.length, 1, 'one note, not one per text');
    assert.equal(await ace('please stop texting me'), 'opted_out');
    assert.equal(sent.length, 0, 'no stop confirmation either');
    assert.ok((await tagsOf(ids[0])).includes('ai-opted-out'));

    // A business we did text still gets the confirmation for a stop in everyday words.
    const bob = await make('Bob Plumbing', other);
    await sql`insert into texts (lead_id, phone, direction, body, sent_by) values (${ids[1]}, ${other}, 'out', 'Hey is this Bob Plumbing?', 'Bot')`;
    await sql`insert into text_consents (phone, lead_id, wording, yes_at) values (${other}, ${ids[1]}, 'Hey is this Bob Plumbing?', now())`;
    assert.equal(await bob('please stop texting me'), 'opted_out');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to.replace(/\D/g, '').slice(-10), other);

    // A number that is no lead at all: nothing sent, a stop still recorded.
    assert.equal(await handleInbound({ lead: undefined, phone: '6025570000', body: 'who is this', textId: 0, send }), 'unknown_number');
    assert.equal(sent.length, 1);
  } finally {
    await sql`delete from text_consents where phone in (${phone}, ${other})`;
    await sql`delete from text_optouts where phone in (${phone}, ${other})`;
    await sql`delete from no_contact where phone in (${phone}, ${other})`;
    for (const id of ids) await sql`delete from leads where id = ${id}`;
    await sql`delete from texts where phone in (${phone}, ${other})`;
    await sql.end?.();
  }
});
