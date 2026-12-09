import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { PRICE_LIST } from '../lib/prices.js';
import { PACKAGES, PROMO_PERCENT, findPackage, orderedPackage, priceOf } from '../lib/site.js';
import { checkOrder } from '../lib/orderCheck.js';
import { verifyWebhook } from '../lib/stripe.js';
import { orderPaid } from '../lib/paid.js';
import { flyerDone } from '../lib/flyerDone.js';

test('every package costs what the one price list says, with and without the promo code', () => {
  assert.equal(PACKAGES.length, PRICE_LIST.packages.length);
  for (const pkg of PACKAGES) {
    const listed = PRICE_LIST.packages.find((p) => p.id === pkg.id);
    assert.ok(listed, pkg.id);
    assert.equal(priceOf(pkg, null), listed.full, pkg.id);
    assert.equal(priceOf(pkg, { code: 'FLYER40' }), listed.promo, pkg.id);
  }
  assert.equal(PROMO_PERCENT, 40);
  assert.equal(priceOf(findPackage('quality'), null), 31.99);
  assert.equal(priceOf(findPackage('animated-3'), { code: 'FLYER40' }), 52.19);
});

const good = {
  pkg: { id: 'basic' }, typed: '', promo: null, signature: 'Pat Smith',
  order: { business: 'Dunkwell Pool Care', service: 'Pool cleaning', name: 'Pat', phone: '(480) 555-0100', email: 'pat@example.com', page: '' },
  files: [{ name: 'ad.png', type: 'image/png', size: 1000 }], photos: [],
};

test('a complete order has no problems', () => {
  assert.deepEqual(checkOrder(good), {});
});

test('every problem with an order is reported at once, next to its own box', () => {
  const errors = checkOrder({ ...good, pkg: null, typed: 'NOPE', signature: '', files: [], order: { ...good.order, business: '', phone: '123', email: 'x' } });
  assert.deepEqual(Object.keys(errors).sort(), ['ad', 'business', 'email', 'package', 'phone', 'promo', 'signature']);
  assert.match(errors.phone, /10 digits/);
  assert.match(errors.promo, /regular price/);
});

test('the price in the signed agreement line must be the price charged', () => {
  const promo = { code: 'FLYER40' };
  const at = (price, agreed, p = promo) => checkOrder({ ...good, typed: p ? 'FLYER40' : '', promo: p, agreed, order: { ...good.order, price } });
  assert.deepEqual(at(19.19, '19.19'), {});
  assert.deepEqual(at(31.99, '31.99', null), {});
  // FLYER40 typed but the line still showed the full price: refused, nothing saved or charged.
  assert.match(at(19.19, '31.99').signature, /\$19\.19 with promo code FLYER40, not the \$31\.99 shown/);
  assert.deepEqual(at(19.19, undefined), {});   // older pages that do not send it are still checked by price alone
});

test('files that are not pictures, or too large, are named in the message', () => {
  const errors = checkOrder({ ...good, files: [{ name: 'notes.pdf', type: 'application/pdf', size: 10 }], photos: [{ name: 'big.jpg', type: 'image/jpeg', size: 9e6 }] });
  assert.match(errors.ad, /notes\.pdf/);
  assert.match(errors.photos, /too large/);
});

test('a Stripe webhook is accepted only with a fresh, correct signature', () => {
  const secret = 'whsec_test', body = '{"id":"evt_1"}', now = 1_765_000_000_000;
  const t = Math.floor(now / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  assert.equal(verifyWebhook(body, `t=${t},v1=${sig}`, secret, now), true);
  assert.equal(verifyWebhook(body + ' ', `t=${t},v1=${sig}`, secret, now), false);
  assert.equal(verifyWebhook(body, `t=${t},v1=${'0'.repeat(64)}`, secret, now), false);
  assert.equal(verifyWebhook(body, `t=${t},v1=${sig}`, secret, now + 10 * 60_000), false);
  assert.equal(verifyWebhook(body, `t=${t},v1=${sig}`, '', now), false);
  assert.equal(verifyWebhook(body, '', secret, now), false);
});

test('an order paid twice at once starts one flyer and sends one alert', async () => {
  let paid = false;
  const calls = { flyer: 0, alert: 0, email: 0 };
  const deps = {
    claim: async (order) => { await new Promise((r) => setTimeout(r, 5)); if (paid) return null; paid = true; return { ...order, status: 'paid' }; },
    startFlyer: async () => { calls.flyer++; return true; },
    startBot: async () => {},
    send: async () => { calls.email++; },
    alert: async () => { calls.alert++; },
    mailOn: () => true,
  };
  const order = { id: 'o1', status: 'unpaid', business: 'Dunkwell', package: 'quality', price: 31.99, email: 'p@example.com', signed: true, service: 'Pools', name: 'Pat', phone: '4805550100' };
  await Promise.all([orderPaid(order, 'stripe', deps), orderPaid(order, 'return', deps)]);
  assert.deepEqual(calls, { flyer: 1, alert: 1, email: 1 });
  assert.equal((await orderPaid({ ...order, status: 'paid' }, 'stripe', deps)).status, 'paid');
  assert.equal(calls.flyer, 1);
});

const made = { id: 'order-123', business: 'Dunkwell', email: 'p@example.com', status: 'paid', flyer: { status: 'done', madeAt: '2026-12-08T15:00:00Z' } };

function flyerDeps(hold = false) {
  const seen = new Set();
  const log = { delivered: 0, alerts: [] };
  return {
    log,
    deps: {
      get: async () => made,
      claim: async (id, at) => (seen.has(at) ? false : (seen.add(at), true)),
      held: async () => hold,
      deliver: async () => { log.delivered++; },
      alert: async (subject) => { log.alerts.push(subject); return true; },
      mailOn: () => true,
    },
  };
}

test('a finished flyer is emailed to the customer once, even if the alert comes twice', async () => {
  const { log, deps } = flyerDeps();
  await Promise.all([flyerDone('order-123', deps), flyerDone('order-123', deps)]);
  assert.equal(log.delivered, 1);
  assert.equal(log.alerts.length, 1);
  assert.match(log.alerts[0], /was emailed/);
});

test('with flyer emails on hold, the flyer waits for the owner', async () => {
  const { log, deps } = flyerDeps(true);
  await flyerDone('order-123', deps);
  assert.equal(log.delivered, 0);
  assert.match(log.alerts[0], /waiting for you/);
});

test('no photo was good enough: the customer is told it takes an hour or two, the owner gets an URGENT email linking to the order', async () => {
  const order = { id: '20261208-abc123', number: 1042, name: 'Pat Doe', business: 'Dunkwell Pools', email: 'pat@example.com', status: 'paid', package: 'quality', flyer: { status: 'needs_photo', madeAt: '2026-12-08T15:00:00Z' } };
  const sent = [];
  const alerts = [];
  const deps = {
    get: async () => order, claim: async () => true, held: async () => false, deliver: async () => { throw new Error('no flyer to send'); },
    alert: async (subject, text) => { alerts.push([subject, text]); return true; }, mailOn: () => true,
    send: async (mail) => { sent.push(mail); return { id: 'em_1' }; },
  };
  process.env.LEADS_APP_URL = 'https://calls.example/';
  await flyerDone(order.id, deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'pat@example.com');
  assert.match(sent[0].subject, /Your flyer is on its way \(order WAS-1042\)/);
  assert.match(sent[0].text, /issue getting a good background photo/);
  assert.match(sent[0].text, /an hour or two/);
  assert.match(sent[0].text, /order is safe/);
  assert.doesNotMatch(sent[0].text, /\/photo\/|send (us )?a photo/i);
  assert.match(alerts[0][0], /^URGENT FLYER NOTICE: Dunkwell Pools/);
  assert.match(alerts[0][1], /https:\/\/calls\.example\/flyers\/20261208-abc123/);
  assert.match(alerts[0][1], /pat@example\.com was emailed/);
  // Without email set up the owner is still told, urgently, and that the customer was not told.
  sent.length = 0; alerts.length = 0;
  await flyerDone(order.id, { ...deps, mailOn: () => false });
  assert.equal(sent.length, 0);
  assert.match(alerts[0][0], /^URGENT FLYER NOTICE/);
  assert.match(alerts[0][1], /could not be told/);
  delete process.env.LEADS_APP_URL;
});

test('the thank-you text does not promise 2 to 15 minutes when a Quality or Animated order has no photo', async () => {
  const { NO_PHOTO_WAIT, USUAL_WAIT, photoMissing, waitFor } = await import('../lib/site.js');
  assert.equal(photoMissing({ package: 'quality' }), true);
  assert.equal(photoMissing({ package: 'animated-3', photoFiles: [] }), true);
  assert.equal(photoMissing({ package: 'quality', photoFiles: ['1.jpg'] }), false);
  assert.equal(photoMissing({ package: 'basic' }), false);
  assert.equal(waitFor({ package: 'quality' }), NO_PHOTO_WAIT);
  assert.ok(!NO_PHOTO_WAIT.includes('2 to 15'));
  assert.equal(waitFor({ package: 'basic' }), USUAL_WAIT);
});

test('a photo from the customer replaces the old ones and starts the flyer again', async () => {
  const { photoProblem, remakeRefused, remakeWith } = await import('../lib/remake.js');
  const order = { id: 'o-1', status: 'paid', business: 'Dunkwell', flyer: { status: 'needs_photo' }, sentAt: null, photoFiles: [] };
  assert.equal(remakeRefused(order), '');
  assert.match(remakeRefused({ ...order, flyer: { status: 'done' } }), /already has a finished flyer/);
  assert.match(remakeRefused({ ...order, status: 'unpaid' }), /not paid/);
  assert.match(photoProblem([{ name: 'a.pdf', type: 'application/pdf', size: 10 }]), /isn't a picture/);
  const calls = [];
  const started = await remakeWith(order, [{ name: 'job.jpg', type: 'image/jpeg', size: 1000 }], {}, {
    clear: async (id, kind) => calls.push(['clear', id, kind]),
    save: async () => { calls.push(['save']); return ['1.jpg']; },
    store: async (o) => calls.push(['store', o.photoFiles, 'flyer' in o]),
    reset: async (id) => calls.push(['reset', id]),
    start: async () => { calls.push(['start']); return true; },
  });
  assert.equal(started, true);
  assert.deepEqual(calls, [['clear', 'o-1', 'photo'], ['save'], ['store', ['1.jpg'], false], ['reset', 'o-1'], ['start']]);
});

test('Stripe that never answers gives up within the timeout with a plain error, and nothing hangs', async () => {
  const http = await import('node:http');
  const server = http.createServer(() => {});   // takes the request and never answers
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.STRIPE_API_URL = `http://127.0.0.1:${server.address().port}/v1`;
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_real';
  const { createCheckout } = await import('../lib/stripe.js');
  const t = Date.now();
  try {
    await assert.rejects(
      createCheckout({ order: { id: 'o1', price: 14.99, email: 'p@example.com' }, pkg: { id: 'basic', name: 'Basic flyer', price: 24.99 }, origin: 'https://x', timeoutMs: 300 }),
      /Stripe did not answer \(no answer in 0\.3 seconds\)/,
    );
    assert.ok(Date.now() - t < 3000);
  } finally {
    delete process.env.STRIPE_API_URL;
    delete process.env.STRIPE_SECRET_KEY;
    server.closeAllConnections();
    server.close();
  }
});

test('Basic is no longer sold, but an order placed before still opens its pay link', () => {
  assert.equal(findPackage('basic'), undefined);
  assert.equal(PACKAGES.some((p) => p.tier === 'basic'), false);
  assert.equal(orderedPackage('basic')?.name, 'Basic flyer');
  assert.equal(orderedPackage('basic-3')?.qty, 3);
  assert.equal(orderedPackage('quality')?.id, 'quality');
});

test('the no-photo wait matches the photo flow: website first, then a person, no photo asked of the customer', async () => {
  const { NO_PHOTO_WAIT } = await import('../lib/site.js');
  assert.ok(NO_PHOTO_WAIT.includes('your own website') && NO_PHOTO_WAIT.includes('an hour or two'));
  assert.ok(!/send it|asking for one photo/.test(NO_PHOTO_WAIT));
});
