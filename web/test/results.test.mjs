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
