import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { REPEAT_SECONDS, saveOutcome } from '../lib/outcomeSave.js';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a double tap, two tabs or a retry log one outcome and one attempt', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  try {
    await sql.unsafe(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
    const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`outcome-test-${Date.now()}`}, 'Outcome Test Co', '602-555-0101') returning id`;
    const tap = () => saveOutcome(sql, { id, key: 'no_answer', status: 'attempted', follow: '2026-12-09', by: 'Tester' });
    const saved = await Promise.all([tap(), tap(), tap()]);   // three at once, as a double tap plus a retry would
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
