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
  assert.match(outsideWhy(['480', '602']), /Outside area codes: this number is not in 480 and 602/);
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

test('outside leads are marked, need no Do Not Call check, and can be texted', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']) process.env[k] = 'test-not-real';
  const { sql } = await import('../lib/db.js');
  const { dncDueSql, dncFor, dncSummary, dncTable, isOutsideArea, listedSql, outsideAreaSql, outsideByArea } = await import('../lib/dnc.js');
  const { deliver } = await import('../lib/bot.js');
  const { OPEN } = await import('../lib/outcomes.js');
  const tag = `area-test-${Date.now()}`;
  const sent = [];
  const send = async (to, body) => {
    sent.push([to, body]);
    return { sid: `SM${Date.now()}`, status: 'queued' };
  };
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
    assert.deepEqual(
      flagged.map((r) => r.outside),
      [false, true, true, true],
    );
    // Never "needs a Do Not Call check": our registry subscription does not cover it.
    const due = await sql`select l.phone from leads l where ${mine} and ${dncDueSql()}`;
    assert.deepEqual(
      due.map((r) => r.phone),
      ['602-555-0177'],
    );
    // The Do Not Call page lists only our area codes as needing a list, and counts the rest by area code.
    const s = await dncSummary(OPEN);
    assert.ok(!s.byArea.some((a) => ['801', '702'].includes(a.area)), 'no outside area code in the to-do');
    const out = await outsideByArea();
    assert.equal(out.find((a) => a.area === '801')?.n >= 2, true);
    assert.equal(out.find((a) => a.area === '702')?.open >= 1, true);
    assert.equal(await isOutsideArea('801-555-0177'), true);
    assert.equal(await isOutsideArea('602-555-0177'), false);

    // Since 2026-12-08 an outside number is texted like any other (it just carries the note) and
    // needs no Do Not Call check: the first text goes out after they said yes on a call.
    const ut = rows[1].id;
    await sql`delete from text_consents where phone = '8015550177'`;
    const res = await deliver(ut, 'Hey is this Salt Lake Roofing?', { hello: true, by: 'Tester', send });
    assert.equal(res.ok, true, res.error);
    assert.equal(sent.length, 1);

    // The owner's own test phone is never "outside", whatever its area code.
    await sql`insert into bot_settings (key, value) values ('test_phones', '8015550177') on conflict (key) do update set value = excluded.value`;
    assert.equal(await isOutsideArea('801-555-0177'), false);
    const [{ outside }] = await sql`select ${outsideAreaSql()} as outside from leads l where l.id = ${ut}`;
    assert.equal(outside, false);

    // A business from the owner's own screenshot needs no check either, even one on the registry.
    const [shot] =
      await sql`insert into leads (page_id, business, kind, phone, source) values (${`${tag}-shot`}, 'Sunny Pools', 'call', '480-555-0191', 'screenshot') returning id`;
    await sql`insert into dnc_checks (phone, listed) values ('4805550191', true) on conflict (phone) do update set listed = true, checked_at = now()`;
    const [row] = await sql`select ${dncDueSql()} as due, ${listedSql()} as listed, not ${listedSql()} as callable from leads l where l.id = ${shot.id}`;
    assert.deepEqual([row.due, row.listed, row.callable], [false, false, true]);
    assert.equal(await dncFor('4805550191'), 'clear');

    // Typing another number onto that lead by hand moves no pass to it: it is checked like any other (Thomas, 2026-12-11).
    await sql`update leads set phone = '480-555-0191', phone_source = 'entered by hand' where id = ${shot.id}`;
    const [moved] = await sql`select ${listedSql()} as listed from leads l where l.id = ${shot.id}`;
    assert.equal(moved.listed, true);
    assert.equal(await dncFor('4805550191'), 'listed');
  } finally {
    await sql`delete from dnc_checks where phone = '4805550191'`;
    await sql`delete from text_consents where phone = '8015550177'`;
    await sql`delete from bot_settings where key = 'test_phones'`;
    await sql`delete from leads where page_id like ${`${tag}%`}`;
    await sql.end();
  }
});
