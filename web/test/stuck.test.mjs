import test from 'node:test';
import assert from 'node:assert/strict';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a bot text left "sending" is marked sent if it went out, else handed to a person', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { rescueStuck } = await import('../lib/bot.js');
  const tag = `stuck-test-${Date.now()}`;
  try {
    await ensureSchema();
    const [a, b] =
      await sql`insert into leads (page_id, business, phone) values (${`${tag}-a`}, 'Went Out Pools', '6025550181'), (${`${tag}-b`}, 'Unknown Pools', '6025550182') returning id`;
    const old = new Date(Date.now() - 30 * 60_000);
    await sql`insert into bot_drafts (lead_id, kind, body, status, sending_at) values
      (${a.id}, 'reply', 'It is $19.19 with your promo code.', 'sending', ${old}),
      (${b.id}, 'reply', 'Which style do you like?', 'sending', ${old}),
      (${b.id}, 'followup1', 'Still interested?', 'sending', now())`;
    await sql`insert into texts (lead_id, phone, direction, body, created_at) values (${a.id}, '6025550181', 'out', 'It is $19.19 with your promo code.', ${new Date(old.getTime() + 1000)})`;
    assert.equal(await rescueStuck(), 2); // the one that started a moment ago is left alone
    const states = await sql`select lead_id, kind, status from bot_drafts where lead_id in ${sql([a.id, b.id])} order by id`;
    assert.deepEqual(
      states.map((r) => r.status),
      ['sent', 'unsure', 'sending'],
    );
    const [held] = await sql`select bot_hold from leads where id = ${b.id}`;
    assert.match(held.bot_hold, /may or may not have gone out/);
    assert.equal((await sql`select 1 from lead_tags where lead_id = ${a.id} and tag = 'ai-needs-human'`).length, 0);
  } finally {
    await sql`delete from leads where page_id like ${`${tag}%`}`;
    await sql.end();
  }
});
