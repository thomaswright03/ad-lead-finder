// Leads go back to the shared pool and move between people (Thomas, 2026-12-10). Needs a database.
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;

test('stale call-backs go back to the pool, the rest move together', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js').catch(() => ({}));
  if (ensureSchema) await ensureSchema();
  const o = await import('../lib/ownership.js');
  const tag = `own-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const sam = `Sam ${tag}`;
  const jo = `Jo ${tag}`;
  // The app counts days in Phoenix (lib/ownership.js), so the test does too: the database's own
  // current_date is UTC, a day ahead every evening after 5 PM Phoenix.
  const day = sql`(now() at time zone 'America/Phoenix')::date`;
  const rows = await sql`
    insert into leads (page_id, kind, business, status, owner, owner_at, next_follow_up) values
      (${tag + '-1'}, 'call', 'Stale Co', 'callback', ${sam}, now() - interval '10 days', ${day} - 5),
      (${tag + '-2'}, 'call', 'Soon Co', 'attempted', ${sam}, now(), ${day} - 2),
      (${tag + '-3'}, 'call', 'Fresh Co', 'new', ${sam}, now(), null),
      (${tag + '-4'}, 'call', 'Sold Co', 'paid', ${sam}, now() - interval '10 days', ${day} - 5)
    returning id, business`;
  const id = Object.fromEntries(rows.map((r) => [r.business, r.id]));

  const soon = (await o.goingBackSoon(sam)).map((r) => r.business).sort();
  assert.deepEqual(soon, ['Soon Co', 'Stale Co'], 'warned the day before (and on the day)');

  await o.releaseStale();
  const after = await sql`select business, owner from leads where id in ${sql(Object.values(id))} order by business`;
  assert.deepEqual(
    Object.fromEntries(after.map((r) => [r.business, r.owner])),
    { 'Fresh Co': sam, 'Sold Co': sam, 'Soon Co': sam, 'Stale Co': null },
    'only the stale call-back went back; a sale never does',
  );
  const [t] = await sql`select person, kind from lead_touches where lead_id = ${id['Stale Co']} order by id desc limit 1`;
  assert.deepEqual({ ...t }, { person: sam, kind: 'released' });

  assert.equal(await o.moveAll(sam, jo, 'Thomas'), 2, 'the two open leads move, the sale stays');
  const [{ n }] = await sql`select count(*)::int as n from leads where owner = ${jo}`;
  assert.equal(n, 2);
  assert.equal(await o.release(id['Fresh Co'], 'Thomas'), true);
  const [f] = await sql`select owner from leads where id = ${id['Fresh Co']}`;
  assert.equal(f.owner, null);
  await sql`delete from lead_touches where lead_id in ${sql(Object.values(id))}`;
  await sql`delete from leads where id in ${sql(Object.values(id))}`;
});
