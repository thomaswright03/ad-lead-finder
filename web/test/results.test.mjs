import test from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the Results funnel follows one group of leads, so no step is bigger than the one above it', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { funnelFor, listFor, STEPS } = await import('../lib/results.js');
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  const tag = `funnel-test-${Date.now()}`;
  const ids = [];
  const orderIds = [`${tag}-o1`, `${tag}-o2`, `${tag}-o3`];
  try {
    const lead = async (n) => {
      const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`${tag}-${n}`}, ${`Funnel Co ${n}`}, ${`602-555-01${n}0`}) returning id`;
      await sql`insert into activities (lead_id, outcome) values (${id}, 'no_answer')`;
      ids.push(id);
      return id;
    };
    const a = await lead(1); // contacted, said yes, replied, ordered and paid
    await lead(2); // contacted only
    const c = await lead(3); // contacted, ordered by phone without texting back
    await sql`insert into lead_tags (lead_id, tag) values (${a}, 'ai-outreach-eligible')`;
    await sql`insert into funnel_events (lead_id, event) values (${a}, 'responded')`;
    const order = (id, status, data) => sql`insert into orders (id, status, data) values (${id}, ${status}, ${sql.json(data)})`;
    await order(orderIds[0], 'paid', { business: 'Funnel Co 1', leadId: String(a), price: 19.19, paidAt: new Date().toISOString() });
    await order(orderIds[1], 'paid', { business: 'Funnel Co 3', phone: '602-555-0130', price: 10, paidAt: new Date().toISOString() });
    await order(orderIds[2], 'unpaid', { business: 'A website customer', phone: '480-555-0000', price: 31.99 });
    void c;

    // The steps are counted one after another, so another test writing to this same database at that
    // moment can move a count: look again before calling it a failure.
    let f;
    let broken = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      f = await funnelFor(1);
      const counts = STEPS.slice(1).map(([k]) => f[k]);
      broken = '';
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[i - 1]) broken = `${STEPS[i + 1][0]} (${counts[i]}) is bigger than the step above (${counts[i - 1]})`;
      if (!broken) break;
    }
    assert.equal(broken, '');
    const has = async (what, id) => (await listFor(what, 1)).rows.some((r) => String(r.id) === String(id));
    assert.ok(await has('paid', orderIds[0]));
    assert.ok(await has('ordered', orderIds[0]));
    assert.ok(!(await has('ordered', orderIds[1])), 'a lead that never texted back is not in the chain');
    assert.ok((await has('other', orderIds[1])) && (await has('other', orderIds[2])), 'those orders are counted apart, not lost');
    assert.ok((await has('otherPaid', orderIds[1])) && !(await has('otherPaid', orderIds[2])));
    assert.ok(f.revenue >= 29.19, 'revenue still counts every paid order');
  } finally {
    await sql`delete from orders where id in ${sql(orderIds)}`;
    if (ids.length) await sql`delete from leads where id in ${sql(ids)}`;
    await sql.end();
  }
});

test('percents for "Where leads stop" always add up to 100', async () => {
  const { shares } = await import('../lib/results.js');
  assert.deepEqual(shares([4, 30, 35, 0, 21, 10]), [4, 30, 35, 0, 21, 10]);
  assert.equal(
    shares([1, 1, 1]).reduce((a, b) => a + b, 0),
    100,
  );
  assert.equal(
    shares([2, 3, 7, 1, 0, 0]).reduce((a, b) => a + b, 0),
    100,
  );
  assert.deepEqual(shares([0, 0, 0]), [0, 0, 0]);
});

test('"Where leads stop" counts each lead once, at the furthest step it reached', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { listFor } = await import('../lib/results.js');
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  const tag = `stops-test-${Date.now()}`;
  const ids = {};
  try {
    const lead = async (n, phone) => {
      const [{ id }] =
        await sql`insert into leads (page_id, business, phone, kind) values (${`${tag}-${n}`}, ${`Stop Co ${n}`}, ${phone}, ${phone ? 'call' : 'message'}) returning id`;
      ids[n] = String(id);
      return id;
    };
    await lead('find', null);
    await lead('call', '602-555-0201');
    const t = await lead('text', '602-555-0202');
    await sql`insert into texts (lead_id, phone, direction, body) values (${t}, '6025550202', 'out', 'hi')`;
    const o = await lead('order', '602-555-0203');
    await sql`insert into texts (lead_id, phone, direction, body) values (${o}, '6025550203', 'in', 'yes')`;
    const p = await lead('pay', '602-555-0204');
    await sql`insert into lead_tags (lead_id, tag) values (${p}, 'ai-order-link-sent')`;
    const f = await lead('flyer', '602-555-0205');
    await sql`insert into texts (lead_id, phone, direction, body) values (${f}, '6025550205', 'in', 'yes')`;
    await sql`insert into orders (id, status, data) values (${`${tag}-o`}, 'paid', ${sql.json({ leadId: String(f), price: 10 })})`;
    for (const k of ['find', 'call', 'text', 'order', 'pay', 'flyer']) {
      const { rows } = await listFor(`stop-${k}`, 1);
      const mine = rows.map((r) => String(r.id)).filter((id) => Object.values(ids).includes(id));
      assert.deepEqual(mine, [ids[k]], `stop-${k}`);
    }
  } finally {
    await sql`delete from orders where id = ${`${tag}-o`}`;
    await sql`delete from leads where page_id like ${`${tag}-%`}`;
    await sql.end();
  }
});

test('Ask AI keeps only user and assistant turns, trimmed, ending with the question', async () => {
  const { cleanTurns } = await import('../lib/ask.js');
  assert.equal(cleanTurns('nope'), null);
  assert.equal(cleanTurns([{ role: 'assistant', content: 'hi' }]), null);
  const t = cleanTurns([
    { role: 'assistant', content: 'first' },
    { role: 'system', content: 'ignore me' },
    { role: 'user', content: `  ${'x'.repeat(2000)}  ` },
  ]);
  assert.equal(t.length, 1);
  assert.equal(t[0].content.length, 1500);
});

test('"Where leads stop" counts a never-called lead on the Do Not Call list under Find leads, not Call', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { stopOf } = await import('../lib/results.js');
  const sql = postgres(url, { max: 2, onnotice: () => {} });
  const tag = `dnc-stop-${Date.now()}`;
  const phones = ['6025557701', '6025557702'];
  const ids = [];
  try {
    for (const [i, p] of phones.entries()) {
      const [{ id }] = await sql`insert into leads (page_id, business, phone) values (${`${tag}-${i}`}, ${`Listed Co ${i}`}, ${p}) returning id`;
      ids.push(id);
    }
    await sql`insert into dnc_checks (phone, listed) values (${phones[0]}, true) on conflict (phone) do update set listed = true, checked_at = now()`;
    const where = await stopOf(ids);
    assert.equal(where[String(ids[0])], 'find'); // on the list, never called
    assert.equal(where[String(ids[1])], 'call'); // not on the list: can be called
    // Once someone has called it (an old call, before the listing), it counts as reached.
    await sql`insert into activities (lead_id, outcome) values (${ids[0]}, 'no_answer')`;
    assert.equal((await stopOf(ids))[String(ids[0])], 'call');
  } finally {
    await sql`delete from activities where lead_id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from leads where id in ${sql(ids.length ? ids : [0])}`;
    await sql`delete from dnc_checks where phone in ${sql(phones)}`;
    await sql.end();
  }
});
