// The order form's server actions (app/order/actions.js), called with a real FormData the way the
// form sends it: the promo box, a form with mistakes, and a good order without Stripe. Needs a
// throwaway database (TEST_DATABASE_URL).
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;
// The first bytes of a real PNG, then padding: enough for the picture check.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(2000).fill(1)]);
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
    if (files) fd.append('ad', new File([PNG], 'ad.png', { type: 'image/png' }));
    return fd;
  };
  const good = {
    package: 'animated',
    business: 'Dunkwell Pool Care (test)',
    service: 'Pool cleaning',
    area: 'Mesa',
    name: 'Pat Test',
    phone: '(480) 555-0100',
    email: 'pat@example.com',
    phoneOn: 'contact',
    signature: 'Pat Test',
    agreed: '25.79', // the price in the agreement line they signed
    promo: 'FLYER40',
  };
  let id;
  try {
    const bad = await placeOrder(null, form({ ...good, email: 'not an email', business: '' }));
    assert.match(bad.error, /Please fix the 2 boxes marked below/);
    assert.ok(bad.errors.email && bad.errors.business);
    assert.equal(bad.values.email, 'not an email'); // nothing typed is lost

    // A file only named .png is refused with a plain message, never stored as a picture.
    const fake = form({ ...good }, false);
    fake.append('ad', new File([new Uint8Array(2000).fill(1)], 'ad.png', { type: 'image/png' }));
    const notPic = await placeOrder(null, fake);
    assert.match(notPic.errors.ad, /"ad.png" isn't a picture we can open/);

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
    assert.equal(order.price, 25.79); // Animated with the promo code
    assert.equal(order.fullPrice, 42.99);
    assert.equal(order.adFiles.length, 1);
    assert.equal(order.signed.name, 'Pat Test');
  } finally {
    if (id) await sql`delete from orders where id = ${id}`.catch(() => {});
    await sql.end();
  }
});

test('only real picture bytes count as a picture', async () => {
  const { looksLikeImage } = await import('../lib/orderCheck.js');
  const b = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
  assert.ok(looksLikeImage(b([0xff, 0xd8, 0xff, 0xe0])));
  assert.ok(looksLikeImage(b([0x89], 'PNG')));
  assert.ok(looksLikeImage(b('GIF89a')));
  assert.ok(looksLikeImage(b('RIFF', [0, 0, 0, 0], 'WEBP')));
  assert.ok(looksLikeImage(b([0, 0, 0, 24], 'ftypheic')));
  assert.ok(!looksLikeImage(b('%PDF-1.7')));
  assert.ok(!looksLikeImage(b('hello, this is text')));
});
