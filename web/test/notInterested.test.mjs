import test from 'node:test';
import assert from 'node:assert/strict';

// "Not interested" on a conversation (Thomas, 2026-12-16): mark a lead who said no, stop everything, undo.
// Needs a throwaway Postgres for the second test: TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a lead marked Not interested is out of Needs you', async () => {
  if (url) process.env.DATABASE_URL = url;
  const { inNeedsYou, NOT_INTERESTED_TAG, TAGS } = await import('../lib/tags.js');
  assert.equal(TAGS[NOT_INTERESTED_TAG].label, 'Marked not interested');
  assert.equal(inNeedsYou(['ai-needs-human', NOT_INTERESTED_TAG]), false);
  assert.equal(inNeedsYou(['ai-follow-up-promised', NOT_INTERESTED_TAG]), false);
});

test('marking stops what was written and leaves every list; Undo puts it back; a buying sign takes it off', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { setMode } = await import('../lib/bot.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { addTag, NOT_INTERESTED_TAG, notCaredFor, tagsOf } = await import('../lib/tags.js');
  const { markNotInterested, unmarkNotInterested } = await import('../lib/notInterested.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('pause_all', 'off') on conflict (key) do update set value = 'off'`;
  await setMode('off');
  const phone = `480558${String(Date.now()).slice(-4)}`;
  // A message lead, not a call lead: the refill test (run at the same time on the same database) counts open call leads.
  const [lead] = await sql`insert into leads (page_id, business, kind, phone, text_ok, status, next_follow_up)
                           values (${`noint-${Date.now()}`}, 'No Thanks Pools', 'message', ${phone}, true, 'messaged', current_date + 2) returning *`;
  try {
    await addTag(lead.id, 'ai-outreach-eligible');
    await addTag(lead.id, 'ai-needs-human', { why: 'test' });
    const [{ id: queued }] = await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead.id}, 'reply', 'Any post doing well?', 'queued') returning id`;
    const [{ id: mail }] = await sql`insert into emails (lead_id, address, subject, body, status) values (${lead.id}, 'a@b.co', 'Hi', 'Hello', 'queued') returning id`;

    assert.equal(await markNotInterested(lead.id, 'Thomas'), 'marked');
    assert.equal(await markNotInterested(lead.id, 'Thomas'), 'already');
    let [row] = await sql`select status, next_follow_up from leads where id = ${lead.id}`;
    assert.equal(row.status, 'not_interested');
    assert.equal(row.next_follow_up, null, 'out of Call today');
    let tags = await tagsOf(lead.id);
    assert.ok(tags.includes(NOT_INTERESTED_TAG) && tags.includes('ai-followups-stopped'));
    assert.ok(!tags.includes('ai-closed'), "never on Drew's almost-bought list");
    assert.equal((await sql`select status from bot_drafts where id = ${queued}`)[0].status, 'dismissed');
    assert.equal((await sql`select status from emails where id = ${mail}`)[0].status, 'dismissed');
    const [{ n }] = await sql`select count(*)::int as n from lead_tags g where g.lead_id = ${lead.id} and g.tag = 'ai-needs-human' and ${notCaredFor()}`;
    assert.equal(n, 0, 'out of Needs you in SQL too');

    // Undo: the status and follow-up day it had, nudges back on.
    assert.equal(await unmarkNotInterested(lead.id, 'Thomas'), true);
    [row] = await sql`select status, next_follow_up::text as d from leads where id = ${lead.id}`;
    assert.equal(row.status, 'messaged');
    assert.ok(row.d);
    tags = await tagsOf(lead.id);
    assert.ok(!tags.includes(NOT_INTERESTED_TAG) && !tags.includes('ai-followups-stopped'));
    assert.equal(await unmarkNotInterested(lead.id, 'Thomas'), false);

    // Sold and Do not contact are never overwritten.
    await sql`update leads set status = 'sold' where id = ${lead.id}`;
    assert.equal(await markNotInterested(lead.id, 'Thomas'), 'kept');
    await sql`update leads set status = 'messaged' where id = ${lead.id}`;

    // Marked again, then they ask the price: the mark comes off.
    await markNotInterested(lead.id, 'Thomas');
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${lead.id}, ${phone}, 'in', 'how much is it?') returning id`;
    await handleInbound({ lead, phone, body: 'how much is it?', textId });
    assert.ok(!(await tagsOf(lead.id)).includes(NOT_INTERESTED_TAG));
    assert.notEqual((await sql`select status from leads where id = ${lead.id}`)[0].status, 'not_interested');
  } finally {
    await sql`delete from bot_settings where key = ${`not-interested:${lead.id}`}`;
    await sql`delete from emails where lead_id = ${lead.id}`;
    await sql`delete from texts where phone = ${phone}`;
    await sql`delete from leads where id = ${lead.id}`;
    await sql.end();
  }
});
