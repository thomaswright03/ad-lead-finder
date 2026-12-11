import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres for the second test (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the drip tags: a finished drip is a tag of its own, and the old "last nudge" no longer ends the drip for good', async () => {
  if (url) process.env.DATABASE_URL = url;
  const { DRIP_DONE, TAGS, TEXT_DRIP_ROUND } = await import('../lib/tags.js');
  assert.ok(!DRIP_DONE.includes('ai-followup-2-sent'));
  assert.ok(DRIP_DONE.includes('messenger-queue'));
  for (const t of ['ai-drip-finished', 'email-drip-finished']) assert.ok(TAGS[t]?.label, t);
  assert.deepEqual(TEXT_DRIP_ROUND, ['ai-followup-1-sent', 'ai-followup-2-sent', 'ai-drip-finished']);
});

test('any text from them starts the text drip over', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { addTag, tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'`;
  const phone = `480555${String(Date.now()).slice(-4)}`;
  // No phone on the row itself: the leads triggers (Do Not Call, no-contact list) stay out of it, so this
  // test can't lock rows another test file is using at the same moment (CI saw a deadlock).
  const [lead] = await sql`insert into leads (page_id, business, kind) values (${`drip-${Date.now()}`}, 'Drip Pools', 'call') returning *`;
  try {
    for (const t of ['ai-outreach-eligible', 'ai-followup-1-sent', 'ai-followup-2-sent', 'ai-drip-finished']) await addTag(lead.id, t);
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${lead.id}, ${phone}, 'in', 'sorry, busy week') returning id`;
    await handleInbound({ lead, phone, body: 'sorry, busy week', textId });
    assert.deepEqual(await tagsOf(lead.id), ['ai-outreach-eligible']);
  } finally {
    await sql`delete from leads where id = ${lead.id}`;
    await sql.end();
  }
});
