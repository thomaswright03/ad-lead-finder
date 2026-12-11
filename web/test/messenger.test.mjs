import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { capToday, coldIntro, dripIntro, moveToMessenger, needsExample, underCap } from '../lib/messenger.js';

test('the daily cap holds back first messages but never a lead that already answered', () => {
  const leads = [{ status: 'new' }, { status: 'mockup_sent' }, { status: 'messaged' }, { status: 'new' }, { status: 'interested' }];
  const { shown, waiting } = underCap(leads, 1);
  assert.deepEqual(
    shown.map((l) => l.status),
    ['new', 'mockup_sent', 'messaged', 'interested'],
  );
  assert.equal(waiting, 1);
  assert.equal(underCap(leads, 0).shown.length, 3);
});

test('first message wording', () => {
  assert.equal(
    dripIntro('Ace Fence', 'Drew Smith'),
    "Hi Ace Fence, it's Drew. We talked a little while back about ready to post flyers for your Facebook ads. Here's an example of one. Mind if I send you an animated version?",
  );
  assert.equal(needsExample(dripIntro('Ace Fence', 'Drew')), true);
  assert.equal(needsExample(coldIntro('fence', 'Mesa')), false);
  assert.match(dripIntro('Ace Fence', null), /^Hi Ace Fence, it's Wright AI Solutions\./);
  assert.match(coldIntro('', ''), /home service ad running in your area/);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('who moves to Messenger, and who never does', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  try {
    await sql.unsafe(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
    const tag = `msgr-${Date.now()}`;
    let n = 0;
    /** @param {Record<string, any>} over */
    const lead = async (over = {}) => {
      n += 1;
      const row = { page_id: `${tag}-${n}`, business: `Co ${n}`, phone: `602555${String(1000 + n)}`, messenger_url: `https://m.me/${tag}${n}`, status: 'new', ...over };
      const [{ id }] = await sql`insert into leads ${sql(row)} returning id`;
      return id;
    };
    const text = (id, direction, daysAgo) =>
      sql`insert into texts (lead_id, phone, direction, body, created_at) values (${id}, '6025550000', ${direction}, 'x', now() - make_interval(days => ${daysAgo}))`;
    const addTag = (id, t) => sql`insert into lead_tags (lead_id, tag) values (${id}, ${t})`;

    const dead = await lead({ status: 'bad_number' });
    const unreached = await lead({ status: 'unreached', trade: 'fence', city: 'Mesa' });
    const dripDone = await lead({ status: 'messaged', owner: 'Drew Smith' });
    await addTag(dripDone, 'ai-followup-2-sent');
    await text(dripDone, 'out', 4);
    const dripRecent = await lead({ status: 'messaged' }); // the last follow-up went out only 2 days ago
    await addTag(dripRecent, 'ai-followup-2-sent');
    await text(dripRecent, 'out', 2);
    const answered = await lead({ status: 'messaged' }); // they replied after the last follow-up
    await addTag(answered, 'ai-followup-2-sent');
    await text(answered, 'out', 6);
    await text(answered, 'in', 5);
    const stopped = await lead({ status: 'unreached' });
    await addTag(stopped, 'ai-opted-out');
    const noPage = await lead({ status: 'unreached', messenger_url: null });
    const notInterested = await lead({ status: 'not_interested' });
    const paid = await lead({ status: 'unreached' });
    await sql`insert into orders (id, status, data) values (${`${tag}-o`}, 'paid', ${sql.json({ leadId: String(paid) })})`;
    const stillCalling = await lead({ status: 'attempted' });

    assert.equal(await moveToMessenger(sql, { force: true }), 3);
    const rows = await sql`select id, kind, status, message from leads where page_id like ${`${tag}-%`} order by id`;
    const kind = Object.fromEntries(rows.map((r) => [r.id, r.kind]));
    assert.deepEqual(
      [dead, unreached, dripDone].map((id) => kind[id]),
      ['message', 'message', 'message'],
    );
    for (const id of [dripRecent, answered, stopped, noPage, notInterested, paid, stillCalling]) assert.equal(kind[id], 'call', `lead ${id} should stay`);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    assert.equal(byId[dripDone].status, 'new');
    assert.match(byId[dripDone].message, /it's Drew\. We talked a little while back/);
    assert.match(byId[unreached].message, /fence ad running in Mesa/);
    const [{ c }] = await sql`select count(*)::int as c from lead_tags where tag = 'messenger-queue' and lead_id in ${sql([dead, unreached, dripDone])}`;
    assert.equal(c, 3);

    // Not again within 10 minutes, and a moved lead never moves twice.
    await sql`update leads set status = 'unreached' where id = ${stillCalling}`;
    assert.equal(await moveToMessenger(sql), 0);
    assert.equal(await moveToMessenger(sql, { force: true }), 1);

    // The cap counts today's first messages.
    await sql`delete from bot_settings where key = 'messenger_daily_cap'`;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix' }).format(new Date());
    const before = await capToday(sql, 'America/Phoenix', day);
    await sql`insert into activities (lead_id, outcome) values (${dead}, 'message_sent'), (${dead}, 'no_reply'), (${unreached}, 'note')`;
    const after = await capToday(sql, 'America/Phoenix', day);
    assert.equal(after.sent, before.sent + 1);
    assert.equal(after.cap, 8);
    await sql`insert into bot_settings (key, value) values ('messenger_daily_cap', '0')`;
    assert.equal((await capToday(sql, 'America/Phoenix', day)).left, 0);
    await sql`delete from bot_settings where key = 'messenger_daily_cap'`;

    await sql`delete from orders where id = ${`${tag}-o`}`;
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
  } finally {
    await sql.end();
  }
});
