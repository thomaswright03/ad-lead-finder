import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
// The first bytes of a real PNG, then padding: enough for the picture check.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(2000).fill(1)]);

test('pause everything: the order form takes no new order and no payment page opens', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const { placeOrder } = await import('../app/order/actions.js');
  const { setPaused, paused } = await import('../lib/settings.js');
  const { sql } = await import('../lib/db.js');
  const fd = new FormData();
  for (const [k, v] of Object.entries({
    package: 'quality',
    business: 'Paused Pool Care (test)',
    service: 'Pool cleaning',
    area: 'Mesa',
    name: 'Pat Test',
    phone: '(480) 555-0100',
    email: 'pat@example.com',
    phoneOn: 'contact',
    signature: 'Pat Test',
    agreed: '31.99',
  }))
    fd.append(k, v);
  fd.append('ad', new File([PNG], 'ad.png', { type: 'image/png' }));
  try {
    await setPaused(true);
    assert.equal(await paused(), true);
    const res = await placeOrder(null, fd);
    assert.match(res.error, /paused/i);
    assert.equal((await sql`select count(*)::int as n from orders where data->>'business' = 'Paused Pool Care (test)'`)[0].n, 0, 'no order was saved');
  } finally {
    await setPaused(false);
    await sql`delete from orders where data->>'business' = 'Paused Pool Care (test)'`;
  }
});
