// Each read screenshot's NEW / DUPLICATE answer is texted to the phone it came from (lib/adShots.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('screenshot answers go out once, one text per phone, oldest first', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { sendShotAnswers } = await import('../lib/adShots.js');
  await ensureSchema();
  await sql`update ad_shots set answered_at = now() where answered_at is null`;
  const text = async (phone) => (await sql`insert into texts (phone, direction, body) values (${phone}, 'in', '') returning id`)[0].id;
  const [a, b, c] = [await text('8015550100'), await text('8015550100'), await text('8015550199')];
  await sql`insert into ad_shots (text_id, media_ids, status, answer, done_at) values
    (${a}, ${[1]}, 'done', 'NEW: Sunny Pools (480-555-0199)', now()),
    (${b}, ${[2]}, 'done', 'DUPLICATE: Bay to Bin (found Dec 9, texted Dec 12)', now()),
    (${c}, ${[3]}, 'done', 'NEW: Other Phone Co', now()),
    (${c}, ${[4]}, 'new', null, null),
    (${c}, ${[5]}, 'done', 'old one', now() - interval '2 days')`;
  const sent = [];
  const send = async (to, body) => {
    sent.push([to, body]);
    return { sid: 'SM1', status: 'queued' };
  };
  assert.deepEqual(await sendShotAnswers(send), { answers: 3, texts: 2 });
  assert.deepEqual(
    sent.sort((x, y) => x[0].localeCompare(y[0])),
    [
      ['8015550100', 'NEW: Sunny Pools (480-555-0199)\nDUPLICATE: Bay to Bin (found Dec 9, texted Dec 12)'],
      ['8015550199', 'NEW: Other Phone Co'],
    ],
  );
  sent.length = 0;
  assert.deepEqual(await sendShotAnswers(send), { answers: 0, texts: 0 }, 'never sent twice');
  assert.equal(sent.length, 0);
});
