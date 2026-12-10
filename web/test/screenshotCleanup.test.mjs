// Ad screenshots are deleted only when nobody needs them (lib/adShots.js, deleteOldScreenshots).
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('a lead still being called keeps its screenshot; a finished one loses it 10 minutes after', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { deleteOldScreenshots } = await import('../lib/adShots.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const tag = `pic-test-${Date.now()}`;
  const lead = async (n, status, daysAgo) => {
    const [{ id }] = await sql`insert into leads (page_id, business, status, source, updated_at)
      values (${`${tag}-${n}`}, ${`Pic Co ${n}`}, ${status}, 'screenshot', now() - ${daysAgo} * interval '1 day') returning id`;
    const [{ token }] = await sql`insert into lead_pictures (lead_id, media_type, data) values (${id}, 'image/png', ${Buffer.from('png')}) returning token`;
    // The status trigger leaves updated_at alone, so set the picture link without touching it.
    await sql`update leads set ad_image_url = ${`/api/pictures/${token}`}, updated_at = now() - ${daysAgo} * interval '1 day' where id = ${id}`;
    return id;
  };
  try {
    const calling = await lead(1, 'attempted', 30); // no answer for a month: still in Call today
    const closedLong = await lead(2, 'not_interested', 0.01); // about 14 minutes ago
    const closedRecent = await lead(3, 'sold', 0.002); // about 3 minutes ago: Undo could still matter
    const wrongNumber = await lead(4, 'bad_number', 30); // wrong or disconnected number: finished too
    const [{ id: textId }] = await sql`insert into texts (phone, direction, body, created_at) values ('6025550199', 'in', '', now() - interval '11 days') returning id`;
    const [{ id: oldPic }] = await sql`insert into text_media (text_id, media_type, data) values (${textId}, 'image/png', ${Buffer.from('a')}) returning id`;
    const [{ id: newPic }] = await sql`insert into text_media (text_id, media_type, data) values (${textId}, 'image/png', ${Buffer.from('b')}) returning id`;
    await sql`insert into ad_shots (text_id, media_ids, created_at) values (${textId}, ${[oldPic]}, now() - interval '11 days')`;
    await sql`insert into ad_shots (text_id, media_ids) values (${textId}, ${[newPic]})`;

    const done = await deleteOldScreenshots();
    assert.ok(done.leadScreenshots >= 1 && done.textedScreenshots >= 1);
    const has = async (id) => (await sql`select count(*)::int n from lead_pictures where lead_id = ${id}`)[0].n;
    const link = async (id) => (await sql`select ad_image_url from leads where id = ${id}`)[0].ad_image_url;
    assert.equal(await has(calling), 1);
    assert.match(await link(calling), /^\/api\/pictures\/[0-9a-f]{32}$/);
    assert.equal(await has(closedLong), 0);
    assert.equal(await link(closedLong), null);
    assert.equal(await has(closedRecent), 1);
    assert.equal(await has(wrongNumber), 0);
    const left = (await sql`select id from text_media where text_id = ${textId}`).map((r) => r.id);
    assert.deepEqual(left.map(Number), [Number(newPic)]);
  } finally {
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
    await sql`delete from ad_shots where text_id in (select id from texts where phone = '6025550199')`;
    await sql`delete from texts where phone = '6025550199'`;
    await sql.end();
  }
});
