import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

// Deltas, not totals: other database tests run against the same database at the same time.
test('refill check: looks up new leads once, then counts only untouched textable ones', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { readyCounts, refillCheck } = await import('../lib/refill.js');
  const stamp = String(Date.now()).slice(-6);
  const n = (/** @type {string} */ a) => `${a}1${stamp}`;
  const cell = n('480'),
    land = n('602'),
    dnc = n('623'),
    texted = n('520'),
    called = n('928'),
    unknown = n('505');
  const mine = [cell, land, dnc, texted, called, unknown];
  const types = { [cell]: 'mobile', [land]: 'landline', [dnc]: 'mobile', [texted]: 'mobile', [called]: 'mobile' };
  let asked = 0;
  const lookup = async (/** @type {string} */ p) => (p in types ? (asked++, { type: types[p], carrier: null }) : null);
  try {
    await ensureSchema();
    await sql`update bot_settings set value = 'off' where key = 'pause_all'`;
    const before = await readyCounts();
    for (const [i, p] of mine.entries()) {
      await sql`insert into leads (page_id, business, kind, phone, status)
        values (${`rf:${stamp}:${i}`}, 'Refill Test', 'call', ${`(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`}, ${p === called ? 'attempted' : 'new'})`;
    }
    await sql`insert into dnc_checks (phone, listed) values (${dnc}, true) on conflict (phone) do update set listed = true`;
    await sql`insert into texts (phone, direction, body) values (${texted}, 'out', 'hi')`;

    const got = await refillCheck({ lookup, max: 1000 });
    assert.equal(got.paused, false);
    // Every open call lead's number not checked or proven yet (2026-12-14: only confirmed cell phones
    // are in Call today): the cell, the landline, the called lead and the one texted with no delivery
    // report. Not the Do Not Call number.
    assert.equal(asked, 4, 'every open, unproven, reachable number is looked up');
    assert.equal(got.ready - before.ready, 1, 'the cell phone');
    assert.equal(got.landlines - before.landlines, 1);
    assert.equal(got.unchecked - before.unchecked, 1, 'the number Twilio did not answer for');
    // Asked again: nothing is looked up twice.
    await refillCheck({ lookup, max: 1000 });
    assert.equal(asked, 4);
    // Paused: nothing is looked up (it costs money) and the search is told.
    await sql`update bot_settings set value = 'on' where key = 'pause_all'`;
    types[unknown] = 'mobile';
    assert.equal((await refillCheck({ lookup, max: 1000 })).paused, true);
    assert.equal(asked, 4);
  } finally {
    await sql`update bot_settings set value = 'off' where key = 'pause_all'`;
    await sql`delete from leads where page_id like ${`rf:${stamp}:%`}`;
    await sql`delete from line_checks where phone = any(${mine})`;
    await sql`delete from dnc_checks where phone = any(${mine})`;
    await sql`delete from texts where phone = any(${mine})`;
    await sql.end();
  }
});
