import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test("numbers texts can't reach stay out of Call today and its count, and are listed on Can't text", { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { ensureSchema } = await import('../lib/schema.js');
  const { cantTextSql, textableSql, uncheckedSql } = await import('../lib/lineCheck.js');
  const stamp = String(Date.now()).slice(-7);
  // Thomas, 2026-12-12: All Terrain Landscape Creations (an internet phone) was still in Call today.
  const n = {
    bounced: `602${stamp}`, // a text to it failed for good
    voip: `480${stamp}`, // the refill's line check said internet phone, never texted
    cell: `520${stamp}`, // a cell phone
    unchecked: `623${stamp}`, // not looked up yet
    proven: `928${stamp}`, // looked up as a landline, but it texted us: it gets texts
  };
  try {
    await ensureSchema();
    for (const [k, phone] of Object.entries(n))
      await sql`insert into leads (page_id, business, kind, phone, status) values (${`ct:${stamp}:${k}`}, ${k}, 'call', ${`(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}`}, 'new')`;
    await sql`insert into text_bad_numbers (phone, code) values (${n.bounced}, '30006')`;
    await sql`insert into line_checks (phone, line_type) values (${n.voip}, 'nonFixedVoip'), (${n.cell}, 'mobile'), (${n.proven}, 'landline')`;
    await sql`insert into texts (phone, direction, body) values (${n.proven}, 'in', 'yes text me')`;
    const rows = await sql`select l.business, ${cantTextSql()} as cant, ${textableSql()} as ok, ${uncheckedSql()} as wait
      from leads l where l.page_id like ${`ct:${stamp}:%`} order by l.business`;
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.business, r.cant])), { bounced: true, voip: true, cell: false, unchecked: false, proven: false });
    // Thomas, 2026-12-14: only CONFIRMED numbers go to Call today; one not checked yet waits.
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.business, r.ok])), { bounced: false, voip: false, cell: true, unchecked: false, proven: true });
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.business, r.wait])), { bounced: false, voip: false, cell: false, unchecked: true, proven: false });

    // The menu's "to call" count leaves them out too.
    const { pipelineCounts } = await import('../lib/pipeline.js');
    // The count is for the whole shared test database, and other test files add and remove call
    // leads at the same moment, so a try that another file disturbed is measured again.
    const deltas = [];
    for (let i = 0; i < 15 && deltas.at(-1) !== 1; i += 1) {
      // A short pause lets the other file's burst of writes finish before the next try.
      if (i) await new Promise((r) => setTimeout(r, 300));
      // The unchecked number is confirmed a cell phone: it comes into the count.
      await sql`delete from line_checks where phone = ${n.unchecked}`;
      const before = (await pipelineCounts({ owner: true, name: `a${stamp}${i}` })).toCall;
      await sql`insert into line_checks (phone, line_type) values (${n.unchecked}, 'mobile')`;
      const after = (await pipelineCounts({ owner: true, name: `b${stamp}${i}` })).toCall;
      deltas.push(after - before);
    }
    assert.equal(deltas.at(-1), 1, `the count went up by ${deltas.join(', ')}`);
  } finally {
    await sql`delete from leads where page_id like ${`ct:${stamp}:%`}`;
    await sql`delete from text_bad_numbers where phone = any(${Object.values(n)})`;
    await sql`delete from line_checks where phone = any(${Object.values(n)})`;
    await sql`delete from texts where phone = any(${Object.values(n)})`;
    await sql.end();
  }
});
