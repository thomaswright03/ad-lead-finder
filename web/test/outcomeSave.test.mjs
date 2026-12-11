import test from 'node:test';
import assert from 'node:assert/strict';
import { applySchema } from './applySchema.mjs';
import postgres from 'postgres';
import { REPEAT_SECONDS, saveOutcome } from '../lib/outcomeSave.js';
import { MAX_TRIES, OPEN } from '../lib/outcomes.js';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a double tap, two tabs or a retry log one outcome and one attempt', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  try {
    await applySchema(sql);
    const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`outcome-test-${Date.now()}`}, 'Outcome Test Co', '602-555-0101') returning id`;
    const tap = () => saveOutcome(sql, { id, key: 'no_answer', status: 'attempted', follow: '2026-12-09', by: 'Tester' });
    const saved = await Promise.all([tap(), tap(), tap()]); // three at once, as a double tap plus a retry would
    assert.deepEqual(saved.filter(Boolean).length, 1);
    const [{ n }] = await sql`select count(*)::int as n from activities where lead_id = ${id}`;
    const [{ attempts, status }] = await sql`select attempts, status from leads where id = ${id}`;
    assert.equal(n, 1);
    assert.equal(attempts, 1);
    assert.equal(status, 'attempted');
    // A different outcome, or a note with different words, is a new entry, not a repeat.
    assert.equal(await saveOutcome(sql, { id, key: 'note', notes: 'asked for a call Friday' }), true);
    assert.equal(await saveOutcome(sql, { id, key: 'voicemail', status: 'attempted', follow: '2026-12-10' }), true);
    const [{ m }] = await sql`select count(*)::int as m from activities where lead_id = ${id}`;
    assert.equal(m, 3);
    assert.ok(REPEAT_SECONDS >= 5 && REPEAT_SECONDS <= 30);
    await sql`delete from leads where id = ${id}`;
  } finally {
    await sql.end();
  }
});

test('a lead tried five times and never reached leaves the queue', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  try {
    const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`tries-test-${Date.now()}`}, 'Never Home Co', '602-555-0102') returning id`;
    const tries = ['no_answer', 'voicemail', 'no_answer', 'no_answer'];
    for (const key of tries) {
      await sql`update activities set created_at = created_at - interval '1 minute' where lead_id = ${id}`; // not a repeat tap
      await saveOutcome(sql, { id, key, status: 'attempted', follow: '2026-12-09' });
    }
    assert.equal((await sql`select status from leads where id = ${id}`)[0].status, 'attempted');
    await sql`update activities set created_at = created_at - interval '1 minute' where lead_id = ${id}`;
    await saveOutcome(sql, { id, key: 'voicemail', status: 'attempted', follow: '2026-12-11' });
    const [lead] = await sql`select status, next_follow_up, attempts from leads where id = ${id}`;
    assert.equal(lead.status, 'unreached');
    assert.equal(lead.next_follow_up, null);
    assert.equal(lead.attempts, MAX_TRIES);
    assert.ok(!OPEN.includes('unreached'), 'not in the queue');

    // A lead someone once talked to is never given up on by this rule.
    const [{ id: talked }] = await sql`insert into leads (page_id, business, phone) values (${`tries-test-b-${Date.now()}`}, 'Busy Co', '602-555-0103') returning id`;
    await saveOutcome(sql, { id: talked, key: 'callback', status: 'callback', follow: '2026-12-09' });
    for (let i = 0; i < MAX_TRIES; i += 1) {
      await sql`update activities set created_at = created_at - interval '1 minute' where lead_id = ${talked}`;
      await saveOutcome(sql, { id: talked, key: 'no_answer', status: 'attempted', follow: '2026-12-09' });
    }
    assert.equal((await sql`select status from leads where id = ${talked}`)[0].status, 'attempted');
    await sql`delete from leads where id in ${sql([id, talked])}`;
  } finally {
    await sql.end();
  }
});

test('Do not contact is final: a later tap does not change it (Thomas, 2026-12-11)', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  try {
    await applySchema(sql);
    const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`dnc-final-${Date.now()}`}, 'Leave Us Alone Co', '602-555-0109') returning id`;
    assert.equal(await saveOutcome(sql, { id, key: 'do_not_call', status: 'do_not_call', by: 'Tester' }), true);
    await sql`update activities set created_at = created_at - interval '1 minute' where lead_id = ${id}`;
    assert.equal(await saveOutcome(sql, { id, key: 'interested', status: 'interested', by: 'Tester' }), false);
    assert.equal(await saveOutcome(sql, { id, key: 'note', notes: 'they called back angry', by: 'Tester' }), true, 'a note still saves');
    const [lead] = await sql`select status from leads where id = ${id}`;
    assert.equal(lead.status, 'do_not_call');
    const [kept] = await sql`select 1 from no_contact where phone = '6025550109'`;
    assert.ok(kept, 'the number stays on the no-call list');
    await sql`delete from leads where id = ${id}`;
    await sql`delete from no_contact where phone = '6025550109'`;
  } finally {
    await sql.end();
  }
});
