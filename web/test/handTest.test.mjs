import test from 'node:test';
import assert from 'node:assert/strict';
import { HAND_COUNT, HAND_GROUPS, HAND_TAGS, handGroupFor, smsHref } from '../lib/handTestRules.js';

// Thomas, 2026-12-15: "set 30 leads aside for me ... I'll text 10 at noon, 10 more at 2:30 and then
// 10 more at 5". Set-aside leads leave Call today and the auto "I know them" sender until put back.
test('hand test: 30 leads in three groups of 10, each group a known tag', () => {
  assert.equal(HAND_COUNT, 30);
  assert.deepEqual(
    HAND_GROUPS.map((g) => g.time),
    ['12:00 PM', '2:30 PM', '5:00 PM'],
  );
  const groups = Array.from({ length: 30 }, (_, i) => handGroupFor(i, 30));
  for (const tag of HAND_TAGS) {
    assert.equal(groups.filter((g) => g === tag).length, 10, tag);
  }
  // Fewer leads than 30: still the earliest groups first, never past the last group.
  assert.deepEqual(
    Array.from({ length: 4 }, (_, i) => handGroupFor(i, 4)),
    [HAND_TAGS[0], HAND_TAGS[0], HAND_TAGS[1], HAND_TAGS[1]],
  );
  assert.equal(handGroupFor(0, 1), HAND_TAGS[0]);
  assert.equal(smsHref('602-555-0101'), 'sms:+16025550101');
  assert.equal(smsHref(''), null);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('hand test: set-aside leads leave Call today and the auto sender; put back returns them', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  // Its own database: this test takes every lead in Call today, which other test files read at the same time.
  const { default: postgres } = await import('postgres');
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  const dbName = `handtest_${Date.now()}`;
  await admin.unsafe(`create database ${dbName}`);
  const own = new URL(url);
  own.pathname = `/${dbName}`;
  process.env.DATABASE_URL = own.toString();
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { setAside, handLeads, putBack } = await import('../lib/handTest.js');
  const { knownSql } = await import('../lib/closer.js');
  const { TAGS } = await import('../lib/tags.js');
  for (const tag of HAND_TAGS) assert.ok(TAGS[tag], `${tag} has a label`);
  try {
    await ensureSchema();
    const phones = Array.from({ length: 36 }, (_, i) => `602555${String(i).padStart(4, '0')}`);
    for (const [i, p] of phones.entries())
      await sql`insert into leads (page_id, business, kind, phone, status, local_number) values (${`hand-${i}`}, ${`Biz ${i}`}, 'call', ${p}, 'new', true)`;
    await sql`insert into dnc_checks (phone, listed) select unnest(${phones}::text[]), false`;
    await sql`insert into line_checks (phone, line_type) select unnest(${phones}::text[]), 'mobile'`;
    // Not to be picked: already texted, on the Do Not Call list, someone else's, and already called.
    await sql`insert into texts (lead_id, phone, direction, body) select id, ${phones[0]}, 'out', 'hi' from leads where page_id = 'hand-0'`;
    await sql`update dnc_checks set listed = true where phone = ${phones[1]}`;
    await sql`update leads set owner = 'Drew' where page_id = 'hand-2'`;
    await sql`update leads set status = 'attempted' where page_id = 'hand-3'`;
    const bad = ['Biz 0', 'Biz 1', 'Biz 2', 'Biz 3'];

    assert.equal(await setAside('Thomas'), 30);
    const held = await handLeads();
    assert.equal(held.length, 30);
    assert.ok(held.every((/** @type {any} */ l) => !bad.includes(l.business)));
    for (const tag of HAND_TAGS) assert.equal(held.filter((/** @type {any} */ l) => l.tag === tag).length, 10);
    // Out of every queue: the same exclusion Call today, the menu counts and the auto sender use.
    const [{ n }] = await sql`select count(*)::int as n from leads l where l.page_id like 'hand-%' and not ${knownSql()}`;
    assert.equal(n, 6);
    // A note on each lead says why it left the queue.
    const [{ notes }] = await sql`select count(*)::int as notes from activities where outcome = 'note' and notes like 'Set aside for Thomas%'`;
    assert.equal(notes, 30);

    // One back, then all back.
    assert.equal(await putBack(Number(held[0].id), 'Thomas'), 1);
    assert.equal((await handLeads()).length, 29);
    assert.equal(await putBack(null, 'Thomas'), 29);
    const [{ m }] = await sql`select count(*)::int as m from leads l where l.page_id like 'hand-%' and not ${knownSql()}`;
    assert.equal(m, 36);
  } finally {
    await sql.end();
    await admin.unsafe(`drop database if exists ${dbName} with (force)`);
    await admin.end();
  }
});
