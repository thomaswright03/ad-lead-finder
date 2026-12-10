import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('lead pages read every lead column except the flyer HTML, plus has_flyer', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql, leadCols } = await import('../lib/db.js');
  await sql.unsafe(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
  const [{ id }] = await sql`insert into leads (page_id, business, flyer_status, flyer_html)
                             values ('leadcols-test', 'Cols Test', 'done', ${`<p>${'x'.repeat(5000)}</p>`}) returning id`;
  try {
    const [lead] = await sql`select ${sql.unsafe(await leadCols())} from leads l where l.id = ${id}`;
    assert.equal(lead.business, 'Cols Test');
    assert.equal(lead.has_flyer, true);
    assert.equal('flyer_html' in lead, false);
    assert.ok('ref' in lead && 'flyer_status' in lead && 'found_at' in lead);
  } finally {
    await sql`delete from leads where id = ${id}`;
    await sql.end();
  }
});
