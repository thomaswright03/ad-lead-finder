import test from 'node:test';
import assert from 'node:assert/strict';
import { callAreaCodes, listAreas, outsideArea, outsideWhy } from '../lib/areas.js';
import { CALL_AREA_CODES } from '../lib/areaCodes.js';

// The area codes we call (area-codes.json). Numbers outside them are kept but never called or texted.

test('the area codes come from one place, and CALL_AREA_CODES overrides them', () => {
  assert.deepEqual(CALL_AREA_CODES, ['480', '520', '602', '623', '928']);
  assert.deepEqual(callAreaCodes({}), ['480', '520', '602', '623', '928']);
  assert.deepEqual(callAreaCodes({ CALL_AREA_CODES: '602, 801 ,480,x,602' }), ['480', '602', '801']);
  assert.equal(listAreas(['480', '602', '928']), '480, 602 and 928');
  assert.match(outsideWhy(['480', '602']), /outside the area codes we call \(480 and 602\)/);
});

test('a full number in another area code is outside; a short or missing one is not', () => {
  const az = callAreaCodes({});
  assert.equal(outsideArea('801-555-0123', az), true);
  assert.equal(outsideArea('+1 (801) 555-0123', az), true);
  assert.equal(outsideArea('800-767-5747', az), true);
  assert.equal(outsideArea('(602) 555-0123', az), false);
  assert.equal(outsideArea('928.555.0123', az), false);
  assert.equal(outsideArea('555-0123', az), false);
  assert.equal(outsideArea('', az), false);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('outside leads stay in the database but out of the queue, the counts, the Do Not Call to-do and every text', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { dncDueSql, dncSummary, dncTable, isOutsideArea, outsideAreaSql, outsideByArea } = await import('../lib/dnc.js');
  const { deliver, sendDraft } = await import('../lib/bot.js');
  const { OPEN } = await import('../lib/outcomes.js');
  const tag = `area-test-${Date.now()}`;
  const sent = [];
  const send = async (to, body) => { sent.push([to, body]); return { sid: `SM${Date.now()}`, status: 'queued' }; };
  try {
    await dncTable();
    await sql`delete from bot_settings where key = 'test_phones'`;
    const rows = await sql`insert into leads (page_id, business, kind, phone) values
      (${`${tag}-az`}, 'Phoenix Pools', 'call', '602-555-0177'),
      (${`${tag}-ut`}, 'Salt Lake Roofing', 'call', '801-555-0177'),
      (${`${tag}-ut2`}, 'Provo Paint', 'call', '(801) 555-0178'),
      (${`${tag}-nv`}, 'Vegas Turf', 'call', '702-555-0177')
      returning id, phone`;
    const ids = rows.map((r) => r.id);
    const mine = sql`l.id in ${sql(ids)}`;
    // Kept in the database, and told apart by the same rule the queue uses.
    const flagged = await sql`select l.phone, ${outsideAreaSql()} as outside from leads l where ${mine} order by l.id`;
    assert.deepEqual(flagged.map((r) => r.outside), [false, true, true, true]);
    // Never "needs a Do Not Call check": an outside number is not called at all.
    const due = await sql`select l.phone from leads l where ${mine} and ${dncDueSql()}`;
    assert.deepEqual(due.map((r) => r.phone), ['602-555-0177']);
    // The Do Not Call page lists only our area codes as needing a list, and counts the rest by area code.
    const s = await dncSummary(OPEN);
    assert.ok(!s.byArea.some((a) => ['801', '702'].includes(a.area)), 'no outside area code in the to-do');
    const out = await outsideByArea();
    assert.equal(out.find((a) => a.area === '801')?.n >= 2, true);
    assert.equal(out.find((a) => a.area === '702')?.open >= 1, true);
    assert.equal(await isOutsideArea('801-555-0177'), true);
    assert.equal(await isOutsideArea('602-555-0177'), false);

    // No text of any kind goes to an outside number: the first text, a person's text, a bot text.
    const ut = rows[1].id;
    for (const opts of [{ hello: true, by: 'Tester' }, { by: 'Tester' }, { by: 'Bot' }, { consentRequest: true, by: 'Bot' }]) {
      const res = await deliver(ut, 'Hey is this Salt Lake Roofing?', { ...opts, send });
      assert.equal(res.ok, undefined);
      assert.equal(res.outside, true);
      assert.match(res.error, /outside the area codes we call/);
    }
    assert.equal(sent.length, 0, 'nothing was sent');

    // A bot text the bot queued for an outside lead: not sent, dismissed, and the bot stops picking the lead.
    await sql`insert into lead_tags (lead_id, tag, added_by) values (${ut}, 'ai-outreach-eligible', 'test') on conflict do nothing`;
    const [draft] = await sql`insert into bot_drafts (lead_id, kind, body, status) values (${ut}, 'hello', 'Hey is this Salt Lake Roofing?', 'queued') returning id`;
    const res = await sendDraft(draft.id, null, { send });
    assert.equal(res.outside, true);
    const [{ status }] = await sql`select status from bot_drafts where id = ${draft.id}`;
    assert.equal(status, 'dismissed');
    const left = await sql`select 1 from lead_tags where lead_id = ${ut} and tag = 'ai-outreach-eligible'`;
    assert.equal(left.length, 0, 'the bot no longer picks this lead');
    assert.equal(sent.length, 0, 'nothing was sent');

    // The owner's own test phone is never "outside", whatever its area code.
    await sql`insert into bot_settings (key, value) values ('test_phones', '8015550177') on conflict (key) do update set value = excluded.value`;
    assert.equal(await isOutsideArea('801-555-0177'), false);
    const [{ outside }] = await sql`select ${outsideAreaSql()} as outside from leads l where l.id = ${ut}`;
    assert.equal(outside, false);
  } finally {
    await sql`delete from bot_settings where key = 'test_phones'`;
    await sql`delete from leads where page_id like ${`${tag}%`}`;
    await sql.end();
  }
});
