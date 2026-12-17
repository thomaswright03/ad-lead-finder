import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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
    package: 'animated',
    business: 'Paused Pool Care (test)',
    service: 'Pool cleaning',
    area: 'Mesa',
    name: 'Pat Test',
    phone: '(480) 555-0100',
    email: 'pat@example.com',
    phoneOn: 'contact',
    signature: 'Pat Test',
    agreed: '42.99',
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

// Security check round 5, issue 2: the paths that used to skip the switch.
test('pause everything: no delay email, no agreement email, and a switch that cannot be read counts as paused', async () => {
  const { flyerDone } = await import('../lib/flyerDone.js');
  const { orderPaid } = await import('../lib/paid.js');
  const order = {
    id: 'order-paused-1',
    status: 'paid',
    business: 'Paused Pool Care (test)',
    email: 'pat@example.com',
    package: 'animated',
    flyer: { status: 'needs_photo', madeAt: '2026-12-11T08:00:00Z' },
  };
  for (const held of [async () => true, async () => Promise.reject(new Error('database down'))]) {
    const sent = [];
    const alerts = [];
    const res = await flyerDone(order.id, {
      get: async () => order,
      claim: async () => true,
      claimDelay: async () => true,
      held,
      deliver: async () => assert.fail('nothing is delivered'),
      alert: async (subject, text) => alerts.push([subject, text]),
      mailOn: () => true,
      send: async (mail) => sent.push(mail),
    });
    assert.equal(sent.length, 0, 'the customer gets no delay email while paused');
    assert.equal(res.delivered, false);
    assert.match(alerts[0][1], /was NOT told about the delay/);
  }
  for (const paused of [async () => true, async () => Promise.reject(new Error('database down'))]) {
    let emails = 0;
    const unpaid = {
      id: 'o-paused',
      status: 'unpaid',
      business: 'Paused Pool Care (test)',
      package: 'quality',
      price: 31.99,
      email: 'p@example.com',
      signed: true,
      service: 'Pools',
      name: 'Pat',
      phone: '4805550100',
    };
    const paid = await orderPaid(unpaid, 'stripe', {
      claim: async (o) => ({ ...o, status: 'paid' }),
      startFlyer: async () => true,
      startBot: async () => {},
      send: async () => (emails += 1),
      alert: async () => {},
      mailOn: () => true,
      paused,
    });
    assert.equal(paid.status, 'paid', 'the payment is still recorded');
    assert.equal(emails, 0, 'no agreement email while paused');
  }
});

test('pause everything: a missing row is paused, and a payment page expires in about half an hour', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { paused, setPaused } = await import('../lib/settings.js');
  const { sql } = await import('../lib/db.js');
  const { CHECKOUT_MINUTES } = await import('../lib/stripe.js');
  try {
    await setPaused(false);
    assert.equal(await paused(), false);
    await sql`delete from bot_settings where key = 'pause_all'`;
    assert.equal(await paused(), true, 'deleting the row can never switch things back on');
  } finally {
    await setPaused(false);
  }
  assert.ok(CHECKOUT_MINUTES >= 30 && CHECKOUT_MINUTES <= 35);
});

test('the flyer-finished call is answered only with a fresh one-time token from the flyer job (round 5, issue 14)', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { POST } = await import('../app/api/alerts/flyer/route.js');
  const { tokenHash } = await import('../lib/jobToken.js');
  const { sql } = await import('../lib/db.js');
  const call = (/** @type {string} */ token) =>
    POST(new Request('https://site.test/api/alerts/flyer?id=no-such-order', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} }));
  assert.equal((await call('')).status, 401);
  assert.equal((await call('z'.repeat(43))).status, 401);
  const token = randomBytes(32).toString('base64url');
  await sql`insert into bot_tokens (token) values (${tokenHash(token)})`;
  assert.equal((await call(tokenHash(token))).status, 401, 'what the table holds is not itself a token');
  assert.equal((await call(token)).status, 200);
  assert.equal((await call(token)).status, 401, 'a token works once');
});
