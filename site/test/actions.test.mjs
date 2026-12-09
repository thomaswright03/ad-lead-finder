// The order form's server actions (app/order/actions.js), called with a real FormData the way the
// form sends it: the promo box, a form with mistakes, and a good order without Stripe. Needs a
// throwaway database (TEST_DATABASE_URL).
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;
// Set before the first import: lib/db.js picks the database (or files) once, when it loads.
if (url) process.env.DATABASE_URL = url;

test('the promo box accepts only the real code', async () => {
  const { checkPromo } = await import('../app/order/actions.js');
  assert.deepEqual(await checkPromo('flyer40'), { ok: true, code: 'FLYER40', percent: 40 });
  assert.deepEqual(await checkPromo('FLYER41'), { ok: false });
  assert.deepEqual(await checkPromo(''), { ok: false });
});

test('placeOrder: mistakes come back with what was typed; a good order is saved and goes to the thank-you page', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const { placeOrder } = await import('../app/order/actions.js');
  const { getOrder } = await import('../lib/store.js');
  const { sql } = await import('../lib/db.js');
  const form = (fields, files = true) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    if (files) fd.append('ad', new File([new Uint8Array(2000).fill(1)], 'ad.png', { type: 'image/png' }));
    return fd;
  };
  const good = {
    package: 'quality',
    business: 'Dunkwell Pool Care (test)',
    service: 'Pool cleaning',
    area: 'Mesa',
    name: 'Pat Test',
    phone: '(480) 555-0100',
    email: 'pat@example.com',
    phoneOn: 'contact',
    signature: 'Pat Test',
    agreed: '19.19', // the price in the agreement line they signed
    promo: 'FLYER40',
  };
  let id;
  try {
    const bad = await placeOrder(null, form({ ...good, email: 'not an email', business: '' }));
    assert.match(bad.error, /Please fix the 2 boxes marked below/);
    assert.ok(bad.errors.email && bad.errors.business);
    assert.equal(bad.values.email, 'not an email'); // nothing typed is lost

    await assert.rejects(
      () => placeOrder(null, form(good)),
      (e) => {
        const m = String(e.digest || '').match(/\/thanks\?order=([\w-]+)/);
        id = m?.[1];
        return Boolean(id);
      },
    );
    const order = await getOrder(id);
    assert.equal(order.status, 'unpaid');
    assert.equal(order.price, 19.19); // Quality with the promo code
    assert.equal(order.fullPrice, 31.99);
    assert.equal(order.adFiles.length, 1);
    assert.equal(order.signed.name, 'Pat Test');
  } finally {
    if (id) await sql`delete from orders where id = ${id}`.catch(() => {});
    await sql.end();
  }
});
