import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('a text that cannot arrive: a landline is not texted again and its call lead comes back today', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql, today } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { textFailed, badNumber } = await import('../lib/textFail.js');
  const { deliver } = await import('../lib/bot.js');
  const stamp = Date.now();
  const phone = `602${String(stamp).slice(-7)}`;
  const other = `480${String(stamp).slice(-7)}`;
  try {
    await ensureSchema();
    const [lead] = await sql`insert into leads (page_id, business, kind, phone, status, next_follow_up)
      values (${`t:${stamp}`}, 'Landline Plumbing', 'call', ${phone}, 'interested', ${today(3)}) returning id`;
    const [lead2] = await sql`insert into leads (page_id, business, kind, phone, status)
      values (${`t2:${stamp}`}, 'Phone Off Pools', 'call', ${other}, 'messaged') returning id`;
    await sql`insert into texts (lead_id, phone, direction, body, sid, status, error_code) values
      (${lead.id}, ${phone}, 'out', 'Hey is this Landline Plumbing?', ${`SMa${stamp}`}, 'undelivered', '30006'),
      (${lead2.id}, ${other}, 'out', 'one', ${`SMb${stamp}`}, 'undelivered', '30003')`;
    await sql`insert into bot_drafts (lead_id, kind, body, status) values (${lead.id}, 'reply', 'x', 'queued')`;

    assert.equal(await textFailed({ sid: `SMa${stamp}`, code: '30006' }), 'bad_number');
    assert.equal(await badNumber(phone), 'it is a landline or cannot get texts');
    const [l] = await sql`select status, next_follow_up::text as d from leads where id = ${lead.id}`;
    assert.deepEqual({ ...l }, { status: 'callback', d: today() });
    const acts = await sql`select outcome from activities where lead_id = ${lead.id}`;
    assert.ok(acts.some((a) => a.outcome === 'cant_text'));
    const [d] = await sql`select status from bot_drafts where lead_id = ${lead.id}`;
    assert.equal(d.status, 'dismissed');
    // A second report for the same number does not log it twice.
    await textFailed({ sid: `SMa${stamp}`, code: '30006' });
    assert.equal((await sql`select count(*)::int as n from activities where lead_id = ${lead.id} and outcome = 'cant_text'`)[0].n, 1);

    // Phone off once: only a note. Twice in a row: given up on.
    assert.equal(await textFailed({ sid: `SMb${stamp}`, code: '30003' }), 'noted');
    assert.equal(await badNumber(other), null);
    await sql`insert into texts (lead_id, phone, direction, body, sid, status, error_code, created_at)
      values (${lead2.id}, ${other}, 'out', 'two', ${`SMc${stamp}`}, 'undelivered', '30003', now() + interval '1 second')`;
    assert.equal(await textFailed({ sid: `SMc${stamp}`, code: '30003' }), 'bad_number');

    // Nothing is sent to it any more.
    process.env.TWILIO_ACCOUNT_SID = 'AC1';
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    process.env.TWILIO_FROM = '+16025550100';
    let sent = 0;
    const res = await deliver(lead.id, 'hello', { by: 'Tom', send: async () => (sent++, { sid: 'x', status: 'queued' }) });
    assert.equal(sent, 0);
    assert.match(res.error, /can't reach this number/);
  } finally {
    await sql`delete from text_bad_numbers where phone in (${phone}, ${other})`;
    await sql`delete from texts where phone in (${phone}, ${other})`;
    await sql`delete from leads where page_id in (${`t:${stamp}`}, ${`t2:${stamp}`})`;
    await sql.end();
  }
});
