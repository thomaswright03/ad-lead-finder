import test, { after } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
after(async () => {
  if (url) await (await import('../lib/db.js')).sql.end();
});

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
    for (const [i, p] of mine.entries()) {
      await sql`insert into leads (page_id, business, kind, phone, status)
        values (${`rf:${stamp}:${i}`}, 'Refill Test', 'call', ${`(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}`}, ${p === called ? 'attempted' : 'new'})`;
    }
    await sql`insert into dnc_checks (phone, listed) values (${dnc}, true) on conflict (phone) do update set listed = true`;
    // The free registry check comes before the paid line check: our area codes need a current clear one.
    for (const p of [cell, land, texted, called])
      await sql`insert into dnc_checks (phone, listed) values (${p}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    await sql`insert into texts (phone, direction, body) values (${texted}, 'out', 'hi')`;

    const got = await refillCheck({ lookup, max: 1000, target: 1e6 });
    assert.equal(got.paused, false);
    // Every open call lead's number not checked or proven yet (2026-12-14: only confirmed cell phones
    // are in Call today): the cell, the landline, the called lead and the one texted with no delivery
    // report. Not the Do Not Call number.
    assert.equal(asked, 4, 'every open, unproven, reachable number is looked up');
    // Counted for this test's own numbers only: other test files add and remove call leads in the
    // same database at the same moment, so the whole count's change is not this test's to read.
    const own = await readyCounts({ only: mine });
    assert.equal(own.ready, 1, 'the cell phone');
    assert.equal(own.landlines, 1);
    assert.equal(own.unchecked, 1, 'the number Twilio did not answer for');
    assert.ok(got.ready >= own.ready && got.unchecked >= own.unchecked && got.landlines >= own.landlines, 'the whole count includes them');
    // Asked again: nothing is looked up twice.
    await refillCheck({ lookup, max: 1000, target: 1e6 });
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
  }
});

// Thomas, 2026-12-16 (shrink Twilio usage): what the paid line check is spent on.
test('line check: free Do Not Call check first, and untouched leads only until enough cell phones wait', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { lookUpNewLeads } = await import('../lib/refill.js');
  const stamp = String(Date.now()).slice(-6);
  const n = (/** @type {string} */ a, /** @type {number} */ i) => `${a}${i}${stamp}`;
  const fresh = [1, 2, 3, 4, 5, 6].map((i) => n('480', i));
  const worked = n('602', 7);
  const due = n('623', 8); // our area code, never checked against the registry: no first text could go
  const mine = [...fresh, worked, due];
  /** @type {string[]} */ const asked = [];
  const lookup = async (/** @type {string} */ p) => (mine.includes(p) ? (asked.push(p), { type: 'mobile', carrier: null }) : null);
  try {
    await ensureSchema();
    for (const [i, p] of mine.entries()) {
      await sql`insert into leads (page_id, business, kind, phone, status, found_at)
        values (${`rf2:${stamp}:${i}`}, 'Refill Test', 'call', ${p}, ${p === worked ? 'attempted' : 'new'}, now() + make_interval(secs => ${i}))`;
      if (p !== due) await sql`insert into dnc_checks (phone, listed) values (${p}, false) on conflict (phone) do update set listed = false, checked_at = now()`;
    }
    await lookUpNewLeads({ lookup, max: 1000, need: 2 });
    assert.ok(!asked.includes(due), 'not paid for: it needs the Do Not Call check first');
    assert.ok(asked.includes(worked), 'a lead someone worked is always looked up');
    assert.equal(asked.filter((p) => fresh.includes(p)).length, 2, 'two cell phones were needed, so two untouched leads');
    assert.deepEqual(
      asked.filter((p) => fresh.includes(p)),
      [fresh[5], fresh[4]],
      'newest first',
    );
    // Nothing more needed: no untouched lead is looked up.
    asked.length = 0;
    await lookUpNewLeads({ lookup, max: 1000, need: 0 });
    assert.deepEqual(asked, []);
  } finally {
    await sql`delete from leads where page_id like ${`rf2:${stamp}:%`}`;
    await sql`delete from line_checks where phone = any(${mine})`;
    await sql`delete from dnc_checks where phone = any(${mine})`;
  }
});
