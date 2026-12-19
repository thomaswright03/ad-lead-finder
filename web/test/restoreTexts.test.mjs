// Texts lost in the 2026-12-19 database move are read back from Twilio (lib/restoreTexts.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('texts from Twilio are saved once, STOPs go on the stop list, unanswered replies go to Needs you', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+16025550000' });
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { restoreTexts } = await import('../lib/restoreTexts.js');
  await ensureSchema();
  const tag = `restore-test-${Date.now()}`;
  const before = await sql`select value from bot_settings where key = 'shot_phones'`;
  await sql`insert into bot_settings (key, value) values ('shot_phones', '8015550100') on conflict (key) do update set value = excluded.value`;
  const lead = async (n, phone) => (await sql`insert into leads (page_id, business, phone) values (${`${tag}-${n}`}, ${`Co ${n}`}, ${phone}) returning id`)[0].id;
  const a = await lead(1, '(480) 555-0101');
  const b = await lead(2, '480-555-0102');
  const c = await lead(3, '4805550103');
  const sid = (s) => `${tag}-${s}`;
  const msg = (s, direction, from, to, body, at) => ({ sid: sid(s), direction, from, to, body, status: 'delivered', date_created: at });
  const get = async (u) => {
    assert.match(u, /DateSent%3E=2026-12-19/);
    return Response.json({
      messages: [
        msg('old', 'outbound-api', '+16025550000', '+14805550101', 'too early', 'Sat, 19 Dec 2026 09:00:00 +0000'),
        msg('a1', 'outbound-api', '+16025550000', '+14805550101', 'Is this Co 1?', 'Sat, 19 Dec 2026 16:00:00 +0000'),
        msg('a2', 'inbound', '+14805550101', '+16025550000', 'yes it is', 'Sat, 19 Dec 2026 20:10:00 +0000'),
        msg('b1', 'outbound-api', '+16025550000', '+14805550102', 'Is this Co 2?', 'Sat, 19 Dec 2026 16:05:00 +0000'),
        msg('b2', 'inbound', '+14805550102', '+16025550000', 'STOP', 'Sat, 19 Dec 2026 16:30:00 +0000'),
        msg('c1', 'outbound-api', '+16025550000', '+14805550103', 'Is this Co 3?', 'Sat, 19 Dec 2026 16:10:00 +0000'),
        msg('shot', 'inbound', '+18015550100', '+16025550000', '', 'Sat, 19 Dec 2026 17:00:00 +0000'),
        msg('other', 'outbound-api', '+15205559999', '+14805550103', 'another number of ours', 'Sat, 19 Dec 2026 17:00:00 +0000'),
      ],
      next_page_uri: null,
    });
  };
  try {
    const since = new Date('2026-12-19T10:25:00Z');
    const r = await restoreTexts(since, get);
    assert.deepEqual(r, { twilio: 7, saved: 5, already: 0, skipped: 2, stops: 1, needsYou: 1 });
    const texts = await sql`select lead_id, direction, sent_by, seen from texts where sid like ${`${tag}-%`} order by created_at`;
    assert.equal(texts.length, 5);
    assert.equal(Number(texts[0].lead_id), Number(a));
    assert.equal(texts[0].sent_by, 'Restored from Twilio');
    assert.equal(texts.find((t) => t.direction === 'in').seen, false);
    assert.equal((await sql`select 1 from text_optouts where phone = '4805550102'`).length, 1);
    const tags = async (id) => (await sql`select tag from lead_tags where lead_id = ${id}`).map((t) => t.tag);
    assert.ok((await tags(a)).includes('ai-needs-human'), 'an unanswered reply goes to Needs you');
    assert.ok(!(await tags(b)).includes('ai-needs-human'), 'a STOP does not');
    assert.ok(!(await tags(c)).includes('ai-needs-human'), 'our own last text does not');
    // A second run saves nothing new.
    const again = await restoreTexts(since, get);
    assert.equal(again.saved, 0);
    assert.equal(again.already, 5);
  } finally {
    await sql`delete from texts where sid like ${`${tag}-%`}`;
    await sql`delete from text_optouts where phone = '4805550102'`;
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
    if (before.length) await sql`update bot_settings set value = ${before[0].value} where key = 'shot_phones'`;
    else await sql`delete from bot_settings where key = 'shot_phones'`;
    await sql.end();
  }
});
