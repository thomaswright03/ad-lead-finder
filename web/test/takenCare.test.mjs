import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres for the second test (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('"Taken care of" takes a lead out of Needs you, and only beside a Needs you tag', async () => {
  if (url) process.env.DATABASE_URL = url;
  const { CARED_TAG, inNeedsYou, TAGS } = await import('../lib/tags.js');
  assert.equal(TAGS[CARED_TAG].label, 'Taken care of');
  assert.equal(inNeedsYou(['ai-needs-human']), true);
  assert.equal(inNeedsYou(['ai-follow-up-promised']), true);
  assert.equal(inNeedsYou(['ai-needs-human', CARED_TAG]), false);
  assert.equal(inNeedsYou([CARED_TAG]), false);
  assert.equal(inNeedsYou(['ai-outreach-eligible']), false);
});

test('a lead taken care of comes back to Needs you when they text again or the bot flags it again', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { handleInbound } = await import('../lib/inbound.js');
  const { addTag, CARED_TAG, removeTag, tagsOf } = await import('../lib/tags.js');
  await ensureSchema();
  await sql`insert into bot_settings (key, value) values ('mode', 'off') on conflict (key) do update set value = 'off'`;
  const phone = `480556${String(Date.now()).slice(-4)}`;
  const [lead] = await sql`insert into leads (page_id, business, kind) values (${`cared-${Date.now()}`}, 'Cared Pools', 'call') returning *`;
  try {
    await addTag(lead.id, 'ai-needs-human', { why: 'asked for a call' });
    await addTag(lead.id, CARED_TAG, { by: 'Thomas' });
    assert.ok((await tagsOf(lead.id)).includes(CARED_TAG));
    // They text again: back in Needs you, and the bot still stays out (a person has it).
    const [{ id: textId }] = await sql`insert into texts (lead_id, phone, direction, body) values (${lead.id}, ${phone}, 'in', 'any update?') returning id`;
    await handleInbound({ lead, phone, body: 'any update?', textId });
    let tags = await tagsOf(lead.id);
    assert.ok(!tags.includes(CARED_TAG) && tags.includes('ai-needs-human'));
    const [{ bot_hold }] = await sql`select bot_hold from leads where id = ${lead.id}`;
    assert.ok(bot_hold);
    // A new Needs you tag takes it off too.
    await addTag(lead.id, CARED_TAG, { by: 'Thomas' });
    await addTag(lead.id, 'ai-liability-flag');
    assert.ok(!(await tagsOf(lead.id)).includes(CARED_TAG));
    // Give back to bot takes it off with ai-needs-human.
    await addTag(lead.id, CARED_TAG, { by: 'Thomas' });
    await removeTag(lead.id, 'ai-needs-human');
    tags = await tagsOf(lead.id);
    assert.ok(!tags.includes(CARED_TAG));
  } finally {
    await sql`delete from leads where id = ${lead.id}`;
    await sql.end();
  }
});
