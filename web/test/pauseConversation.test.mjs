import test, { after } from 'node:test';
import assert from 'node:assert/strict';

// "Pause conversation" (Thomas, 2026-12-16): one lead's bot stops at once, even mid-conversation, so a
// person can call them. Needs a throwaway Postgres for the second test: TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a paused lead is out of Needs you and out of the bot', async () => {
  if (url) process.env.DATABASE_URL = url;
  const { inNeedsYou, PAUSED_TAG, TAGS } = await import('../lib/tags.js');
  const { botHandles } = await import('../lib/myLeads.js');
  assert.equal(TAGS[PAUSED_TAG].label, 'Paused to call');
  assert.equal(inNeedsYou(['ai-needs-human', PAUSED_TAG]), false);
  assert.equal(inNeedsYou(['ai-needs-human']), true);
  const lead = { text_ok: true, bot_hold: 'paused by Thomas to call them', status: 'messaged' };
  assert.equal(botHandles({ mode: 'on', lead, tags: ['ai-outreach-eligible', 'ai-needs-human', PAUSED_TAG] }), false);
});

test('pausing stops what the bot already wrote, holds through their next text, and Resume bot hands it back', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.TWILIO_ACCOUNT_SID = 'AC-test';
  process.env.TWILIO_AUTH_TOKEN = 'token';
  process.env.TWILIO_FROM = '+16025550100';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { sendDraft, setMode } = await import('../lib/bot.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { addTag, PAUSED_TAG, removeTag, tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
  await setMode('off');
  const phone = `480557${String(Date.now()).slice(-4)}`;
  const [lead] = await sql`insert into leads (page_id, business, kind, phone, text_ok) values (${`paused-${Date.now()}`}, 'Paused Windows', 'call', ${phone}, true) returning *`;
  let calls = 0;
  const send = async () => {
    calls += 1;
    return { sid: `SM-${Date.now()}` };
  };
  try {
    await addTag(lead.id, 'ai-outreach-eligible');
    const [{ id: queued }] =
      await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead.id}, 'reply', 'How long have you been in business?', 'queued') returning id`;
    const [{ id: mail }] = await sql`insert into emails (lead_id, address, subject, body, status) values (${lead.id}, 'a@b.co', 'Hi', 'Hello', 'queued') returning id`;
    assert.equal(await addTag(lead.id, PAUSED_TAG, { by: 'Thomas', why: 'paused by Thomas to call them' }), true);
    let tags = await tagsOf(lead.id);
    assert.ok(tags.includes('ai-needs-human') && tags.includes(PAUSED_TAG), 'the bot lock goes on with the pause');
    const [{ bot_hold }] = await sql`select bot_hold from leads where id = ${lead.id}`;
    assert.equal(bot_hold, 'paused by Thomas to call them');
    assert.equal((await sql`select status from bot_drafts where id = ${queued}`)[0].status, 'dismissed', 'a text already written does not go');
    assert.equal((await sql`select status from emails where id = ${mail}`)[0].status, 'dismissed', 'an email already written does not go');
    // A bot run that was mid-reply when the pause came in queues its text afterwards: it is refused at send.
    const [{ id: late }] = await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead.id}, 'reply', 'Any post doing well?', 'queued') returning id`;
    assert.ok((await sendDraft(late, null, { send })).error);
    assert.equal(calls, 0, 'nothing went out while paused');
    // They text while paused: still paused, still out of the bot's hands.
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${lead.id}, ${phone}, 'in', 'yes how much?') returning id`;
    await handleInbound({ lead, phone, body: 'yes how much?', textId });
    tags = await tagsOf(lead.id);
    assert.ok(tags.includes(PAUSED_TAG) && tags.includes('ai-needs-human'));
    // Resume bot: both come off, and the bot may answer again.
    await removeTag(lead.id, PAUSED_TAG);
    tags = await tagsOf(lead.id);
    assert.ok(!tags.includes(PAUSED_TAG) && !tags.includes('ai-needs-human'));
    assert.equal((await sql`select bot_hold from leads where id = ${lead.id}`)[0].bot_hold, null);
    // "Give back to bot" on a paused lead ends the pause too.
    await addTag(lead.id, PAUSED_TAG, { by: 'Thomas' });
    await removeTag(lead.id, 'ai-needs-human');
    assert.ok(!(await tagsOf(lead.id)).includes(PAUSED_TAG));
  } finally {
    await sql`delete from emails where lead_id = ${lead.id}`;
    await sql`delete from leads where id = ${lead.id}`;
  }
});

test('a drip email the bot queued before the pause is never sent, and a nudge to a taken-over lead is not either', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  process.env.RESEND_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'Thomas <t@example.org>';
  process.env.EMAIL_POSTAL_ADDRESS = '1 Test St, Tempe AZ';
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { sendQueuedEmails } = await import('../lib/emails.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
  const [lead] =
    await sql`insert into leads (page_id, business, kind, phone, email, text_ok) values (${`pausedmail-${Date.now()}`}, 'Paused Mail Co', 'call', '4805550142', 'owner@pausedmail.test', true) returning *`;
  let posts = 0;
  const post = async () => {
    posts += 1;
    return { ok: true, json: async () => ({ id: 're_1' }) };
  };
  try {
    // Written after the pause was pressed (a run that was mid-write): refused and dismissed at send.
    await sql`insert into lead_tags (lead_id, tag) values (${lead.id}, 'ai-paused')`;
    const [{ id }] = await sql`insert into emails (lead_id, address, direction, subject, body, sent_by, status, kind)
      values (${lead.id}, 'owner@pausedmail.test', 'out', 'Hi', 'Just checking back', 'Bot', 'queued', 'nudge1') returning id`;
    assert.equal((await sendQueuedEmails(post)).sent, 0);
    assert.equal(posts, 0, 'nothing was emailed while paused');
    assert.equal((await sql`select status from emails where id = ${id}`)[0].status, 'dismissed');
    // A nudge to a lead with a person on it is refused too; after Resume, the same kind of email goes.
    await sql`delete from lead_tags where lead_id = ${lead.id}`;
    await sql`update leads set bot_hold = 'a person has this' where id = ${lead.id}`;
    const [{ id: held }] = await sql`insert into emails (lead_id, address, direction, subject, body, sent_by, status, kind)
      values (${lead.id}, 'owner@pausedmail.test', 'out', 'Hi', 'Just checking back', 'Bot', 'queued', 'nudge1') returning id`;
    assert.equal((await sendQueuedEmails(post)).sent, 0);
    assert.equal((await sql`select status from emails where id = ${held}`)[0].status, 'dismissed');
    await sql`update leads set bot_hold = null where id = ${lead.id}`;
    const [{ id: ok }] = await sql`insert into emails (lead_id, address, direction, subject, body, sent_by, status, kind)
      values (${lead.id}, 'owner@pausedmail.test', 'out', 'Hi', 'Just checking back', 'Bot', 'queued', 'nudge1') returning id`;
    assert.equal((await sendQueuedEmails(post)).sent, 1);
    assert.equal(posts, 1);
    assert.equal((await sql`select status from emails where id = ${ok}`)[0].status, 'sent');
  } finally {
    await sql`delete from emails where lead_id = ${lead.id}`;
    await sql`delete from lead_tags where lead_id = ${lead.id}`;
    await sql`delete from leads where id = ${lead.id}`;
  }
});

after(async () => {
  if (!url) return;
  const { sql } = await import('../lib/db.js');
  await sql.end();
});
