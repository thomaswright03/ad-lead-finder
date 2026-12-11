import test from 'node:test';
import assert from 'node:assert/strict';
import { applySchema } from './applySchema.mjs';
import postgres from 'postgres';
import { heldBy, heldByOtherSql, holdFirst, keepHold } from '../lib/holds.js';
import { saveOutcome } from '../lib/outcomeSave.js';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('two callers are given different leads; an outcome or the time running out releases the hold', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  try {
    await applySchema(sql);
    const tag = `hold-test-${Date.now()}`;
    const ids = [];
    for (const n of [1, 2, 3]) {
      const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`${tag}-${n}`}, ${`Hold Co ${n}`}, '602-555-0110') returning id`;
      ids.push(id);
    }
    // Both open Call today at the same moment, with the same order of leads.
    const [a, b] = await Promise.all([holdFirst(sql, ids, 'Thomas'), holdFirst(sql, ids, 'Sam')]);
    assert.notEqual(a, b);
    assert.deepEqual([a, b].sort(), ids.slice(0, 2).sort());
    // Opening it again keeps your own lead; the other caller's lead shows who has it.
    assert.equal(await holdFirst(sql, ids, 'Thomas'), a);
    const [leadB] = await sql`select * from leads where id = ${b}`;
    assert.equal(heldBy(leadB, 'Thomas'), 'Sam');
    assert.equal(heldBy(leadB, 'Sam'), null);
    // Sam logs an outcome: the hold ends and the lead is free.
    await saveOutcome(sql, { id: b, key: 'no_answer', status: 'attempted', follow: '2026-12-09', by: 'Sam' });
    const [afterB] = await sql`select held_by, held_until from leads where id = ${b}`;
    assert.deepEqual(afterB, { held_by: null, held_until: null });
    // Thomas walks away: once the time runs out, Sam can have that lead.
    await sql`update leads set held_until = now() - interval '1 minute' where id = ${a}`;
    assert.equal(await holdFirst(sql, [a], 'Sam'), a);
    assert.equal(heldBy({ held_by: 'Sam', held_until: new Date(Date.now() - 1000) }, 'Thomas'), null);
    // The queue's order: a free lead (no hold at all) is never put behind one this caller holds.
    await sql`update leads set held_by = null, held_until = null where id = ${ids[0]}`;
    await holdFirst(sql, [ids[1]], 'Thomas');
    const order = await sql`select l.id from leads l where l.id in ${sql(ids)} order by ${heldByOtherSql(sql, 'Thomas')} asc, l.id asc`;
    assert.deepEqual(
      order.map((r) => r.id),
      ids,
    );
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
  } finally {
    await sql.end();
  }
});

test('a caller with the page still open keeps the lead; renewing never takes it from someone else', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  try {
    await applySchema(sql);
    const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`keep-${Date.now()}`}, 'Keep Co', '602-555-0111') returning id`;
    assert.equal(await holdFirst(sql, [id], 'Thomas'), id);
    // 14 minutes later the hold is nearly over; the open page renews it.
    await sql`update leads set held_until = now() + interval '1 minute' where id = ${id}`;
    assert.equal(await keepHold(sql, id, 'Thomas'), true);
    const [l] = await sql`select * from leads where id = ${id}`;
    assert.ok(new Date(l.held_until) > new Date(Date.now() + 10 * 60 * 1000), 'renewed for the full time');
    // Drew opens Call today: Thomas still has it, so Drew is not given it and cannot renew it.
    assert.equal(await holdFirst(sql, [id], 'Drew'), null);
    assert.equal(await keepHold(sql, id, 'Drew'), false);
    await sql`delete from leads where id = ${id}`;
  } finally {
    await sql.end();
  }
});

test("no one holds someone else's lead (it would lock its owner out); the app's owner may", { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  try {
    await applySchema(sql);
    const [{ id }] = await sql`insert into leads (page_id, business, phone, owner) values (${`own-${Date.now()}`}, 'Owned Co', '602-555-0112', 'Sam') returning id`;
    assert.equal(await keepHold(sql, id, 'Drew'), false);
    const [l] = await sql`select held_by from leads where id = ${id}`;
    assert.equal(l.held_by, null);
    assert.equal(await keepHold(sql, id, 'sam'), true, 'its own owner may, whatever the case of the name');
    await sql`update leads set held_by = null, held_until = null where id = ${id}`;
    assert.equal(await keepHold(sql, id, 'Thomas', { anyLead: true }), true);
    await sql`delete from leads where id = ${id}`;
  } finally {
    await sql.end();
  }
});
