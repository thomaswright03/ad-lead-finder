import assert from 'node:assert/strict';
import { test } from 'node:test';

// Changing a sample flyer from the Messages page (Thomas, 2026-12-16). The database half needs a throwaway
// Postgres: TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
const { askEdit, beingChanged, editProblem, editsOf, undoEdit } = await import('../lib/flyerEdits.js');

test('what can be asked for', () => {
  assert.equal(editProblem({ n: 2, ask: 'bigger phone number' }), '');
  assert.match(editProblem({ n: 4, ask: 'x' }), /which flyer/);
  assert.match(editProblem({ n: 1, ask: '  ' }), /what to change/);
  assert.match(editProblem({ n: 1, ask: 'a'.repeat(1001) }), /too long/);
  assert.match(editProblem({ n: 1, ask: 'x', photo: { size: 9, bytes: new TextEncoder().encode('<html>...') } }), /not a picture/);
});

test('a change is asked for once, sold only when done, and can be undone', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  await ensureSchema();
  const [{ id }] = await sql`insert into leads (page_id, business, kind, phone, status, campaign)
    values (${`edit-${Date.now()}`}, 'Pool Co', 'call', '6025550188', 'new', 'fbad3') returning id`;
  const leadId = Number(id);
  let starts = 0;
  const start = async () => Boolean((starts += 1));
  const bytes = (/** @type {string} */ s) => Buffer.from(s);
  try {
    assert.match((await askEdit({ leadId, n: 2, ask: 'bigger', by: 'T' }, start)).error || '', /no longer kept/);
    await sql`insert into sample_flyers (lead_id, n, media_type, data, clean, motion) values (${leadId}, 2, 'video/mp4', ${bytes('old')}, ${bytes('oldc')}, 'b5')`;
    assert.deepEqual(await askEdit({ leadId, n: 2, ask: ' bigger ', by: 'T' }, start), { ok: true, started: true });
    assert.match((await askEdit({ leadId, n: 2, ask: 'again', by: 'T' }, start)).error || '', /still being changed/);
    assert.equal(starts, 1);
    assert.deepEqual(await beingChanged(leadId), [2]);
    assert.equal(await undoEdit(leadId, 2), false); // not while one is being made
    // The run puts the new one in its place and keeps the old one (leadfinder/flyeredit.py).
    await sql`update flyer_edits set status = 'done', result = 'Bigger.', old_data = ${bytes('old')}, old_clean = ${bytes('oldc')}, old_motion = 'b5' where lead_id = ${leadId}`;
    await sql`update sample_flyers set data = ${bytes('new')}, clean = ${bytes('newc')} where lead_id = ${leadId}`;
    assert.deepEqual(await beingChanged(leadId), []);
    const [e] = await editsOf(leadId);
    assert.deepEqual([e.n, e.ask, e.status, e.result, e.canUndo], [2, 'bigger', 'done', 'Bigger.', true]);
    assert.equal(await undoEdit(leadId, 2), true);
    const [f] = await sql`select data, clean from sample_flyers where lead_id = ${leadId}`;
    assert.deepEqual([String(f.data), String(f.clean)], ['old', 'oldc']);
    assert.deepEqual(await editsOf(leadId), []);
    assert.equal(await undoEdit(leadId, 2), false);
  } finally {
    await sql`delete from leads where id = ${leadId}`;
    await sql.end();
  }
});
