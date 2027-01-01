import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRICE_LIST } from '../lib/prices.js';
import { callOrderData } from '../lib/callOrder.js';

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('the promo price goes only on an unpaid order at the website price, and the old signature comes off', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { botTables } = await import('../lib/bot.js');
  const { promoOnOrder } = await import('../lib/promoOrder.js');
  await botTables();
  const lead = { id: 999001, business: 'Ace Fence', phone: '602-555-0142', city: 'Mesa' };
  const order = { package: 'animated', email: 'owner@acefence.com', service: 'Fences', priceInfo: '', deal: '', notes: '' };
  const listed = PRICE_LIST.packages.find((p) => p.id === 'animated');
  const ids = ['a', 'b'].map((x) => `promo-test-${Date.now()}-${x}`);
  try {
    for (const [i, status] of ['unpaid', 'paid'].entries())
      await sql`insert into orders (id, status, data) values (${ids[i]}, ${status}, ${sql.json({ ...callOrderData({ id: ids[i], lead, order }), signed: { name: 'Pat Ace' }, checkoutId: 'cs_1' })})`;
    const got = await promoOnOrder(ids[0], 'animated', 'mike10');
    assert.deepEqual([got?.price, got?.fullPrice, got?.promo, got?.signed, got?.checkoutId], [listed.promo, listed.full, 'MIKE10', undefined, 'cs_1']);
    assert.equal(await promoOnOrder(ids[0], 'animated', 'other'), null, 'already at the promo price');
    assert.equal(await promoOnOrder(ids[1], 'animated', 'mike10'), null, 'a paid order never changes');
    const [paid] = await sql`select data from orders where id = ${ids[1]}`;
    assert.equal(paid.data.price, listed.full);
  } finally {
    await sql`delete from orders where id in ${sql(ids)}`;
    await sql.end();
  }
});

test('the button is behind the same checks as every other pay link', () => {
  const src = readFileSync(new URL('../lib/promoLink.js', import.meta.url), 'utf8');
  for (const part of ['requireAuth()', 'leadGuard(', 'paused()', 'payLink: true']) assert.ok(src.includes(part), part);
});
