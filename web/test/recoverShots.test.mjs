// Lost screenshots are fetched again from Twilio and matched to their leads (lib/recoverShots.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('screenshot leads without a picture get it back from Twilio, matched by arrival time', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+16025550000' });
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { recoverLostScreenshots } = await import('../lib/recoverShots.js');
  await ensureSchema();
  const tag = `recover-test-${Date.now()}`;
  const before = await sql`select value from bot_settings where key = 'shot_phones'`;
  await sql`insert into bot_settings (key, value) values ('shot_phones', '8015550100') on conflict (key) do update set value = excluded.value`;
  const lead = async (n, source = 'screenshot') =>
    (await sql`insert into leads (page_id, business, source) values (${`${tag}-${n}`}, ${`Shot Co ${n}`}, ${source}) returning id`)[0].id;
  try {
    const one = await lead(1);
    const [twoA, twoB] = [await lead(2), await lead(3)];
    const kept = await lead(4);
    await sql`insert into lead_pictures (lead_id, media_type, data) values (${kept}, 'image/png', ${Buffer.from('kept')})`;
    const t1 = new Date('2026-12-09T18:59:10Z');
    const t2 = new Date('2026-12-09T19:20:05Z');
    await sql`insert into ad_shots (media_ids, status, lead_ids, created_at) values (${[9001]}, 'done', ${[one, kept]}, ${t1}), (${[9002, 9003]}, 'done', ${[twoA, twoB]}, ${t2})`;
    const png = (s) => new Response(Buffer.from(`\x89PNG${s}`), { headers: { 'content-type': 'image/png' } });
    const asked = [];
    const get = async (u) => {
      asked.push(u);
      if (u.includes('/Messages.json')) {
        assert.match(u, /From=%2B18015550100/);
        return Response.json({
          messages: [
            { sid: 'SMother', date_created: 'Wed, 09 Dec 2026 10:00:00 +0000', num_media: '1', direction: 'inbound', subresource_uris: { media: '/m/other.json' } },
            { sid: 'SM1', date_created: 'Wed, 09 Dec 2026 18:59:07 +0000', num_media: '1', direction: 'inbound', subresource_uris: { media: '/m/1.json' } },
            { sid: 'SM2', date_created: 'Wed, 09 Dec 2026 19:20:01 +0000', num_media: '2', direction: 'inbound', subresource_uris: { media: '/m/2.json' } },
          ],
          next_page_uri: null,
        });
      }
      if (u.endsWith('/m/1.json')) return Response.json({ media_list: [{ uri: '/x/ME1.json' }] });
      if (u.endsWith('/m/2.json')) return Response.json({ media_list: [{ uri: '/x/ME2a.json' }, { uri: '/x/ME2b.json' }] });
      if (u.endsWith('/x/ME1')) return png('one');
      if (u.endsWith('/x/ME2a')) return png('two-a');
      if (u.endsWith('/x/ME2b')) return png('two-b');
      return new Response('no', { status: 404 });
    };
    const r = await recoverLostScreenshots(get);
    assert.deepEqual(r, { leads: 3, recovered: 3, notFound: 0 });
    assert.ok(!asked.some((u) => u.includes('other')), 'a picture text from another time is not used');
    const pic = async (id) => (await sql`select p.data, l.ad_image_url from lead_pictures p join leads l on l.id = p.lead_id where p.lead_id = ${id}`)[0];
    assert.equal(
      Buffer.from((await pic(one)).data)
        .toString()
        .slice(4),
      'one',
    );
    assert.equal(
      Buffer.from((await pic(twoA)).data)
        .toString()
        .slice(4),
      'two-a',
    );
    assert.equal(
      Buffer.from((await pic(twoB)).data)
        .toString()
        .slice(4),
      'two-b',
    );
    assert.match((await pic(one)).ad_image_url, /^\/api\/pictures\/[0-9a-f]{32}$/);
    assert.equal(Buffer.from((await pic(kept)).data).toString(), 'kept');
    // Run again: nothing left to do.
    assert.deepEqual(await recoverLostScreenshots(get), { leads: 0, recovered: 0, notFound: 0 });
  } finally {
    await sql`delete from ad_shots where lead_ids && (select array_agg(id) from leads where page_id like ${`${tag}-%`})`;
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
    if (before.length) await sql`update bot_settings set value = ${before[0].value} where key = 'shot_phones'`;
    else await sql`delete from bot_settings where key = 'shot_phones'`;
    await sql.end();
  }
});
