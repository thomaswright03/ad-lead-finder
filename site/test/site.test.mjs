import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { PRICE_LIST } from '../lib/prices.js';
import { PACKAGES, PROMO_PERCENT, findPackage, orderedPackage, priceOf } from '../lib/site.js';
import { checkOrder, showPhone } from '../lib/orderCheck.js';
import { verifyWebhook } from '../lib/stripe.js';
import { orderPaid } from '../lib/paid.js';
import { flyerDone } from '../lib/flyerDone.js';

test('every package costs what the one price list says, with and without the promo code', () => {
  // Only Animated is sold (Thomas, 2026-12-17): Quality stays in the price list for orders placed before.
  assert.deepEqual(
    PACKAGES.map((p) => p.id),
    ['animated', 'animated-3'],
  );
  for (const pkg of PACKAGES) {
    const listed = PRICE_LIST.packages.find((p) => p.id === pkg.id);
    assert.ok(listed, pkg.id);
    assert.equal(priceOf(pkg, null), listed.full, pkg.id);
    assert.equal(priceOf(pkg, { code: 'FLYER40' }), listed.promo, pkg.id);
  }
  assert.equal(PROMO_PERCENT, 40);
  // An old Quality link opens the Animated flyer; an order placed as Quality keeps its own name.
  assert.equal(findPackage('quality')?.id, 'animated');
  assert.equal(orderedPackage('quality')?.name, 'Quality flyer');
  assert.equal(priceOf(findPackage('animated-3'), { code: 'FLYER40' }), 52.19);
});

const good = {
  pkg: { id: 'basic' },
  typed: '',
  promo: null,
  signature: 'Pat Smith',
  order: { business: 'Dunkwell Pool Care', service: 'Pool cleaning', name: 'Pat', phone: '(480) 555-0100', email: 'pat@example.com', page: '' },
  files: [{ name: 'ad.png', type: 'image/png', size: 1000 }],
  photos: [],
};

test('a complete order has no problems', () => {
  assert.deepEqual(checkOrder(good), {});
});

test('every problem with an order is reported at once, next to its own box', () => {
  const errors = checkOrder({ ...good, pkg: null, typed: 'NOPE', signature: '', files: [], order: { ...good.order, business: '', phone: '123', email: 'x' } });
  assert.deepEqual(Object.keys(errors).sort(), ['ad', 'business', 'email', 'package', 'phone', 'promo', 'signature']);
  assert.match(errors.phone, /10 digits/);
  assert.match(errors.promo, /regular price/);
  // A blank email and a mistyped one get different messages.
  assert.match(errors.email, /doesn't look right/);
  assert.match(checkOrder({ ...good, order: { ...good.order, email: '' } }).email, /^Add an email/);
});

test('the price in the signed agreement line must be the price charged', () => {
  const promo = { code: 'FLYER40' };
  const at = (price, agreed, p = promo) => checkOrder({ ...good, typed: p ? 'FLYER40' : '', promo: p, agreed, order: { ...good.order, price } });
  assert.deepEqual(at(19.19, '19.19'), {});
  assert.deepEqual(at(31.99, '31.99', null), {});
  // FLYER40 typed but the line still showed the full price: refused, nothing saved or charged.
  assert.match(at(19.19, '31.99').signature, /\$19\.19 with promo code FLYER40, not the \$31\.99 shown/);
  assert.deepEqual(at(19.19, undefined), {}); // older pages that do not send it are still checked by price alone
});

test('files that are not pictures, or too large, are named in the message', () => {
  const errors = checkOrder({ ...good, files: [{ name: 'notes.pdf', type: 'application/pdf', size: 10 }], photos: [{ name: 'big.jpg', type: 'image/jpeg', size: 9e6 }] });
  assert.match(errors.ad, /notes\.pdf/);
  assert.match(errors.photos, /too large/);
});

test('a Stripe webhook is accepted only with a fresh, correct signature', () => {
  const secret = 'whsec_test',
    body = '{"id":"evt_1"}',
    now = 1_765_000_000_000;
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
  const calls = { flyer: 0, alert: 0, email: 0, tell: 0 };
  const deps = {
    claim: async (order) => {
      await new Promise((r) => setTimeout(r, 5));
      if (paid) return null;
      paid = true;
      return { ...order, status: 'paid' };
    },
    startFlyer: async () => {
      calls.flyer++;
      return true;
    },
    startBot: async () => {},
    send: async () => {
      calls.email++;
    },
    alert: async () => {
      calls.alert++;
    },
    mailOn: () => true,
    tell: async () => {
      calls.tell++;
    },
  };
  const order = {
    id: 'o1',
    status: 'unpaid',
    business: 'Dunkwell',
    package: 'quality',
    price: 31.99,
    email: 'p@example.com',
    signed: true,
    service: 'Pools',
    name: 'Pat',
    phone: '4805550100',
  };
  await Promise.all([orderPaid(order, 'stripe', deps), orderPaid(order, 'return', deps)]);
  assert.deepEqual(calls, { flyer: 1, alert: 1, email: 1, tell: 1 });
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
      deliver: async () => {
        log.delivered++;
      },
      alert: async (subject) => {
        log.alerts.push(subject);
        return true;
      },
      mailOn: () => true,
    },
  };
}

test('a finished flyer is emailed to the customer once, and the owner gets no email for it', async () => {
  const { log, deps } = flyerDeps();
  await Promise.all([flyerDone('order-123', deps), flyerDone('order-123', deps)]);
  assert.equal(log.delivered, 1);
  // Thomas, 2026-12-15: the owner is emailed only when somebody pays (or a paid order is stuck).
  assert.equal(log.alerts.length, 0);
});

test('the site emails the owner only for a payment or a stuck paid order', async () => {
  const { OWNER_KINDS, alertOwner } = await import('../lib/email.js');
  assert.deepEqual([...OWNER_KINDS].sort(), ['paid', 'paid-order-stuck', 'payment-problem']);
  // No kind (photo received, sign-in locked, ...): dropped before anything is sent.
  assert.equal(await alertOwner('Photo received: Ace', 'x'), false);
});

test('with flyer emails on hold, the flyer waits for the owner', async () => {
  const { log, deps } = flyerDeps(true);
  await flyerDone('order-123', deps);
  assert.equal(log.delivered, 0);
  assert.match(log.alerts[0], /waiting for you/);
});

test('a flyer that does not match its order is held for the owner, not emailed, with each mismatch named', async () => {
  const order = { ...made, flyer: { ...made.flyer, check: 'Shows a date or deadline the order never gave: "Book by".\nThe area on the order ("Tempe") is not on the flyer.' } };
  const alerts = [];
  let delivered = 0;
  await flyerDone(order.id, {
    get: async () => order,
    claim: async () => true,
    held: async () => false,
    deliver: async () => {
      delivered++;
    },
    alert: async (s, t) => {
      alerts.push([s, t]);
      return true;
    },
    mailOn: () => true,
  });
  assert.equal(delivered, 0);
  assert.match(alerts[0][0], /is held: it doesn't match the order/);
  assert.match(alerts[0][1], /- Shows a date or deadline/);
  assert.match(alerts[0][1], /- The area on the order/);
  // A flyer that passed (check '') is emailed as usual.
  const ok = { ...made, flyer: { ...made.flyer, madeAt: '2026-12-08T16:00:00Z', check: '' } };
  await flyerDone(ok.id, {
    get: async () => ok,
    claim: async () => true,
    held: async () => false,
    deliver: async () => {
      delivered++;
    },
    alert: async () => true,
    mailOn: () => true,
  });
  assert.equal(delivered, 1);
});

test('a held flyer nobody sent can be made again; a passed or sent one cannot', async () => {
  const { remakeRefused } = await import('../lib/remake.js');
  const base = { status: 'paid', sentAt: null, flyer: { status: 'done' } };
  assert.equal(remakeRefused({ ...base, flyer: { status: 'done', check: 'x' } }), '');
  assert.match(remakeRefused({ ...base, flyer: { status: 'done', check: '' } }), /already has a finished flyer/);
  assert.match(remakeRefused({ ...base, sentAt: '2026-12-08', flyer: { status: 'done', check: 'x' } }), /already has a finished flyer/);
});

test("the week's quality check lists the newest paid flyers with the fact check's verdict and pass rate", async () => {
  const { weeklyQuality } = await import('../lib/quality.js');
  const now = Date.parse('2026-12-09T12:00:00Z');
  const o = (id, madeAt, check, status = 'paid') => ({ id, business: id, status, flyer: { status: 'done', madeAt, check } });
  const w = weeklyQuality(
    [
      o('a', '2026-12-09T10:00:00Z', ''),
      o('b', '2026-12-08T10:00:00Z', 'Shows the amount $10.'),
      o('c', '2026-12-07T10:00:00Z', null),
      o('d', '2026-11-20T10:00:00Z', ''), // older than a week
      o('e', '2026-12-09T09:00:00Z', '', 'unpaid'),
    ],
    now,
  );
  assert.equal(w.total, 3);
  assert.equal(w.checked, 2);
  assert.equal(w.passed, 1);
  assert.equal(w.rate, 50);
  assert.deepEqual(
    w.sample.map((m) => [m.order.id, m.verdict]),
    [
      ['a', 'passed'],
      ['b', 'held'],
      ['c', 'not checked'],
    ],
  );
  assert.deepEqual(w.sample[1].problems, ['Shows the amount $10.']);
});

test('no photo was good enough: the customer is told it takes an hour or two, the owner gets an URGENT email linking to the order', async () => {
  const order = {
    id: '20261208-abc123',
    number: 1042,
    name: 'Pat Doe',
    business: 'Dunkwell Pools',
    email: 'pat@example.com',
    status: 'paid',
    package: 'quality',
    flyer: { status: 'needs_photo', madeAt: '2026-12-08T15:00:00Z' },
  };
  const sent = [];
  const alerts = [];
  const deps = {
    get: async () => order,
    claim: async () => true,
    claimDelay: async () => true,
    held: async () => false,
    deliver: async () => {
      throw new Error('no flyer to send');
    },
    alert: async (subject, text) => {
      alerts.push([subject, text]);
      return true;
    },
    mailOn: () => true,
    send: async (mail) => {
      sent.push(mail);
      return { id: 'em_1' };
    },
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
  sent.length = 0;
  alerts.length = 0;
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
  const fake = (name, type, text) => new File([text], name, { type });
  assert.match(await photoProblem([fake('a.pdf', 'application/pdf', '%PDF-1.4 hello')]), /isn't a picture/);
  // An SVG that says it is an image is refused: it can carry a script (security check round 2).
  assert.match(await photoProblem([fake('x.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')]), /isn't a picture/);
  assert.match(await photoProblem([fake('x.png', 'image/png', '<html><script>1</script></html>')]), /isn't a picture/);
  assert.equal(await photoProblem([new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], 'ok.jpg', { type: 'image/jpeg' })]), '');
  const calls = [];
  const started = await remakeWith(
    order,
    [{ name: 'job.jpg', type: 'image/jpeg', size: 1000 }],
    {},
    {
      clear: async (id, kind) => calls.push(['clear', id, kind]),
      save: async () => {
        calls.push(['save']);
        return ['1.jpg'];
      },
      store: async (o) => calls.push(['store', o.photoFiles, 'flyer' in o]),
      reset: async (id) => calls.push(['reset', id]),
      start: async () => {
        calls.push(['start']);
        return true;
      },
    },
  );
  assert.equal(started, true);
  assert.deepEqual(calls, [['clear', 'o-1', 'photo'], ['save'], ['store', ['1.jpg'], false], ['reset', 'o-1'], ['start']]);
});

test('Stripe that never answers gives up within the timeout with a plain error, and nothing hangs', async () => {
  const http = await import('node:http');
  const server = http.createServer(() => {}); // takes the request and never answers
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
  assert.equal(
    PACKAGES.some((p) => p.tier === 'basic'),
    false,
  );
  assert.equal(orderedPackage('basic')?.name, 'Basic flyer');
  assert.equal(orderedPackage('basic-3')?.qty, 3);
  assert.equal(orderedPackage('quality')?.id, 'quality');
});

test('the no-photo wait matches the photo flow: website first, then a person, no photo asked of the customer', async () => {
  const { NO_PHOTO_WAIT } = await import('../lib/site.js');
  assert.ok(NO_PHOTO_WAIT.includes('your own website') && NO_PHOTO_WAIT.includes('an hour or two'));
  assert.ok(!/send it|asking for one photo/.test(NO_PHOTO_WAIT));
});

test('the number on the flyer: the mobile number, another number, or none, checked like the mobile number', async () => {
  const { flyerPhoneFrom } = await import('../lib/orderCheck.js');
  assert.equal(flyerPhoneFrom('mobile', '480-555-0100', ''), '480-555-0100');
  assert.equal(flyerPhoneFrom('', '480-555-0100', ''), '480-555-0100');
  assert.equal(flyerPhoneFrom('other', '480-555-0100', '602-555-0199'), '602-555-0199');
  assert.equal(flyerPhoneFrom('none', '480-555-0100', '602-555-0199'), '');
  const errors = checkOrder({ ...good, phoneOn: 'other', order: { ...good.order, flyerPhone: '555' } });
  assert.match(errors.flyerPhoneOther, /10 digits/);
  assert.deepEqual(checkOrder({ ...good, phoneOn: 'none', order: { ...good.order, flyerPhone: '' } }), {});
});

test('the order agreement says which number and website go on the flyer', async () => {
  const { agreementRows } = await import('../lib/agreement.js');
  const row = (o) => agreementRows({ package: 'quality', price: 31.99, ...o }).find(([k]) => k === 'On your flyer');
  assert.deepEqual(row({ flyerPhone: '602-555-0199', website: 'acefence.com' }), ['On your flyer', 'Phone number (602) 555-0199, website acefence.com.']);
  assert.deepEqual(row({ flyerPhone: '' }), ['On your flyer', 'No phone number.']);
  assert.equal(row({}), undefined); // older orders, from before the question
});

test('a customer gets at most one "it may take an hour or two" email per order', async () => {
  const order = {
    id: '20261209-abcdef',
    number: 1050,
    name: 'Pat',
    business: 'Once Pools',
    email: 'pat@example.com',
    status: 'paid',
    package: 'quality',
    flyer: { status: 'needs_photo', madeAt: '2026-12-09T15:00:00Z' },
  };
  const sent = [];
  const alerts = [];
  let first = true;
  const deps = {
    get: async () => order,
    claim: async () => true,
    claimDelay: async () => {
      const ok = first;
      first = false;
      return ok;
    },
    held: async () => false,
    deliver: async () => {},
    alert: async (s, t) => {
      alerts.push(t);
      return true;
    },
    mailOn: () => true,
    send: async (m) => {
      sent.push(m);
      return {};
    },
  };
  await flyerDone(order.id, deps);
  await flyerDone(order.id, { ...deps, get: async () => ({ ...order, flyer: { ...order.flyer, madeAt: '2026-12-09T16:00:00Z' } }) });
  assert.equal(sent.length, 1);
  assert.match(alerts[1], /already told about the delay/);
});

test('a Stripe payment that no order matches is retried by Stripe when the owner cannot be emailed', async () => {
  const dir = (await import('node:fs')).mkdtempSync('/tmp/whk-');
  Object.assign(process.env, { STRIPE_WEBHOOK_SECRET: 'whsec_test', ORDERS_DIR: dir });
  delete process.env.DATABASE_URL;
  delete process.env.RESEND_API_KEY;
  delete process.env.ORDER_ALERT_TO;
  const { POST } = await import('../app/api/stripe/webhook/route.js');
  const body = JSON.stringify({
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_x', payment_status: 'paid', amount_total: 1919, metadata: { order_id: 'WAS-nope' } } },
  });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', 'whsec_test').update(`${t}.${body}`).digest('hex');
  const res = await POST(new Request('http://x/api/stripe/webhook', { method: 'POST', body, headers: { 'stripe-signature': `t=${t},v1=${sig}` } }));
  assert.equal(res.status, 500); // the alert could not go out, so Stripe must send it again
});

test('an email can carry an idempotency key, so a retried flyer email is sent once', async () => {
  const { sendEmail } = await import('../lib/email.js');
  const real = globalThis.fetch;
  let seen;
  globalThis.fetch = /** @type {any} */ (
    async (_url, init) => {
      seen = init;
      return { ok: true, json: async () => ({ id: 'em_1' }) };
    }
  );
  try {
    await sendEmail({ to: 'a@b.co', subject: 's', text: 't', key: 'flyer-WAS-1-123' });
    assert.equal(seen.headers['Idempotency-Key'], 'flyer-WAS-1-123');
    await sendEmail({ to: 'a@b.co', subject: 's', text: 't' });
    assert.equal(seen.headers['Idempotency-Key'], undefined);
  } finally {
    globalThis.fetch = real;
  }
});

test('the page link must be a Facebook or Instagram page', async () => {
  const { socialPage } = await import('../lib/orderCheck.js');
  for (const ok of ['https://www.facebook.com/acefence', 'facebook.com/acefence', 'm.facebook.com/profile.php?id=123', 'instagram.com/acefence/', 'https://fb.com/acefence'])
    assert.ok(socialPage(ok), ok);
  for (const bad of ['acefence', 'https://acefence.com', 'facebook.com', 'https://facebook.com.evil.example/x', 'call me 480-555-0100']) assert.ok(!socialPage(bad), bad);
});

test('phone numbers are shown one way everywhere', () => {
  assert.equal(showPhone('480.555.0100'), '(480) 555-0100');
  assert.equal(showPhone('+1 602 555 0199'), '(602) 555-0199');
  assert.equal(showPhone('555-0100'), '555-0100'); // not a full number: shown as typed
  assert.equal(showPhone(''), '');
});

test('/admin says network failures in plain words, and the Stripe check uses STRIPE_API_URL', async () => {
  const { plainError } = await import('../lib/statusCore.js');
  assert.match(plainError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })), /address could not be found/);
  assert.equal(plainError(new TypeError('fetch failed')), 'the connection failed');
  assert.match(plainError(Object.assign(new Error('x'), { name: 'TimeoutError' })), /did not answer in time/);
  const { stripeKey, timed } = await import('../lib/health.js');
  const keep = { key: process.env.STRIPE_SECRET_KEY, api: process.env.STRIPE_API_URL };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  process.env.STRIPE_API_URL = 'http://127.0.0.1:9/v1'; // nothing listens on port 9
  try {
    const r = await timed(stripeKey);
    assert.equal(r.level, 'fail');
    assert.match(r.detail, /127\.0\.0\.1/); // asked the test address, not api.stripe.com
    assert.doesNotMatch(r.detail, /ECONNREFUSED|fetch failed/);
  } finally {
    for (const [k, v] of [
      ['STRIPE_SECRET_KEY', keep.key],
      ['STRIPE_API_URL', keep.api],
    ]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('a Facebook page link cannot smuggle in a javascript: string or a login', async () => {
  const { socialPage } = await import('../lib/orderCheck.js');
  assert.equal(socialPage("javascript:alert(document.domain);'x@facebook.com/x'"), false);
  assert.equal(socialPage('https://user:pw@facebook.com/acefence'), false);
  assert.equal(socialPage('facebook.com/acefence'), true);
  assert.equal(socialPage('https://www.instagram.com/ace.fence/'), true);
});

test('Tempe sales tax: worked out to the cent on top of the price, never inside it', async () => {
  const { TAX, taxOn, withTax } = await import('../lib/site.js');
  assert.equal(TAX.percent, 1.8);
  assert.equal(taxOn(19.19), 0.35);
  assert.equal(withTax(19.19), 19.54);
  assert.equal(withTax(86.99), 88.56);
  for (const p of PRICE_LIST.packages)
    for (const price of [p.full, p.promo]) {
      // No list price lands on half a cent, so the tax shown before paying is the tax Stripe charges.
      const exact = (Math.round(price * 100) * TAX.percent) / 100;
      assert.notEqual(Math.abs((exact % 1) - 0.5) < 1e-9, true, `${price}`);
      assert.equal(Math.round((price + taxOn(price)) * 100), Math.round(withTax(price) * 100));
    }
});

test('every Stripe checkout carries the Tempe tax rate, found or made once', async () => {
  const { createCheckout, paidAmounts } = await import('../lib/stripe.js');
  const real = globalThis.fetch;
  /** @type {any[]} */
  const calls = [];
  globalThis.fetch = /** @type {any} */ (
    async (url, init) => {
      const body = Object.fromEntries(new URLSearchParams(init.body || ''));
      calls.push({ url: String(url), method: init.method, body });
      const json = String(url).includes('/tax_rates?')
        ? { data: [{ id: 'txr_other', active: true, inclusive: false, display_name: 'Phoenix', percentage: 2.3 }] }
        : String(url).endsWith('/tax_rates')
          ? { id: 'txr_tempe' }
          : { id: 'cs_1', url: 'https://checkout.stripe.com/x' };
      return { ok: true, json: async () => json };
    }
  );
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_real';
  try {
    const args = { order: { id: 'o1', price: 19.19, email: 'p@example.com' }, pkg: { id: 'quality', name: 'Quality flyer', price: 31.99 }, origin: 'https://x' };
    await createCheckout(args);
    await createCheckout(args);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url.replace(/^.*\/v1/, '')}`),
      ['GET /tax_rates?active=true&inclusive=false&limit=100', 'POST /tax_rates', 'POST /checkout/sessions', 'POST /checkout/sessions'],
    );
    assert.equal(calls[1].body.percentage, '1.8');
    assert.equal(calls[1].body.inclusive, 'false');
    assert.equal(calls[1].body.display_name, 'Tempe TPT');
    for (const c of calls.slice(2)) {
      assert.equal(c.body['line_items[0][tax_rates][0]'], 'txr_tempe');
      assert.equal(c.body['line_items[0][price_data][unit_amount]'], '1919'); // the flyer price; Stripe adds the tax
    }
    assert.deepEqual(paidAmounts({ amount_total: 1954, total_details: { amount_tax: 35 } }), { tax: 0.35, paidTotal: 19.54 });
    assert.deepEqual(paidAmounts({}), {});
  } finally {
    globalThis.fetch = real;
    delete process.env.STRIPE_SECRET_KEY;
  }
});

test('every price is charged as the same whole cents the agreement shows (round 5, issue 15)', async () => {
  const { cents } = await import('../lib/site.js');
  const { chargeCents } = await import('../lib/stripe.js');
  for (const pkg of PACKAGES) {
    for (const price of [pkg.price, pkg.promoPrice]) {
      assert.equal(chargeCents(price), Number(price.toFixed(2).replace('.', '')), `${pkg.id} ${price}`);
      assert.equal(String(chargeCents(price) / 100), String(price), `${pkg.id} ${price}`);
    }
  }
  // Amounts a naive "times 100" gets wrong in binary still land on the right cent.
  assert.equal(cents(19.99), 1999);
  assert.equal(cents(1.15), 115);
  assert.equal(cents(0.29), 29);
  assert.equal(cents(4.35), 435);
  for (const bad of [0, -1, NaN, 'abc', undefined]) assert.throws(() => chargeCents(bad), /not a price/, String(bad));
});

test('the address Stripe sends a customer back to never comes from the request in production (round 5, issue 19)', async () => {
  const { checkoutOrigin } = await import('../lib/stripe.js');
  const forged = { get: (/** @type {string} */ k) => (k === 'host' ? 'evil.example' : 'https') };
  assert.equal(checkoutOrigin(forged, { VERCEL_ENV: 'production' }), 'https://wrightaisolutions.org');
  assert.equal(checkoutOrigin(forged, { VERCEL_ENV: 'production', SITE_URL: 'https://wrightaisolutions.org/' }), 'https://wrightaisolutions.org');
  assert.equal(checkoutOrigin(forged, { SITE_URL: 'https://set.example' }), 'https://set.example');
  assert.equal(checkoutOrigin({ get: (/** @type {string} */ k) => (k === 'host' ? 'localhost:3001' : null) }, {}), 'http://localhost:3001');
});

test('animation styles: only known ids are kept, each once, and the list matches the flyer maker', async () => {
  const { STYLES, cleanStyles, styleNames } = await import('../lib/styles.js');
  assert.deepEqual(cleanStyles('c4, a3,nope,C4,b4,<b>'), ['c4', 'a3']);
  assert.deepEqual(cleanStyles(['b5', 'b5', 7]), ['b5']);
  assert.deepEqual(cleanStyles(undefined), []);
  assert.equal(styleNames(['c4', 'a3']), 'Glitch, Word roll');
  // The flyer maker's own list (leadfinder/motions.py): every style here is one it can make,
  // except the marker circle (b4), which is not offered on the form.
  const { readFileSync, existsSync } = await import('node:fs');
  const py = readFileSync(new URL('../../leadfinder/motions.py', import.meta.url), 'utf8');
  const made = [...py.matchAll(/^ {4}"([abc]\d)": \(/gm)].map((m) => m[1]).filter((k) => k !== 'b4');
  assert.deepEqual(STYLES.map((s) => s.id).sort(), made.sort());
  for (const s of STYLES) for (const ext of ['mp4', 'webp']) assert.ok(existsSync(new URL(`../public/examples/pick-${s.id}.${ext}`, import.meta.url)), `${s.id}.${ext}`);
});

test('the order form asks for texts in its own unticked box with the full opt-in words (10DLC review)', async () => {
  const { readFile } = await import('node:fs/promises');
  const form = await readFile(new URL('../app/order/OrderForm.js', import.meta.url), 'utf8');
  const box = form.slice(form.indexOf('name="smsOk"') - 200, form.indexOf('name="smsOk"') + 900);
  assert.match(box, /type="checkbox"/);
  assert.doesNotMatch(box, /\bchecked\b(?!=\{v\?\.smsOk)/, 'never ticked for them');
  assert.doesNotMatch(box, /\brequired\b/, 'texts are not a condition of the order');
  // The label and small print come from lib/smsWords.js, and the Terms and Privacy links sit right by the box.
  for (const words of [/\{SMS_LABEL\}/, /\{SMS_DISCLOSURE\}/, /href="\/terms"/, /href="\/privacy"/, /href="\/sms"/]) assert.match(box, words);
  const w = await import('../lib/smsWords.js');
  assert.match(w.SMS_LABEL, /^Yes, Wright AI Solutions may text me .*promotional offers/, 'names the brand and says marketing is included');
  for (const words of [
    /Message frequency varies/,
    /Message and data rates may apply/,
    /Reply STOP to opt out, HELP for help/,
    /not a condition of purchase/,
    /will not share mobile information with third parties for promotional or marketing purposes/,
  ])
    assert.match(w.SMS_DISCLOSURE, words);
  // A yes on a call is confirmed by one text they answer YES to (double opt-in for marketing).
  assert.match(w.SMS_CONFIRM_ASK, /^Wright AI Solutions: .*Reply YES .*Msg & data rates may apply\. Reply STOP to opt out, HELP for help\.$/);
  for (const t of [w.SMS_CONFIRM_ASK, w.SMS_WELCOME, w.SMS_STOP_REPLY, w.SMS_HELP_REPLY]) assert.ok(t.length <= 320 && t.startsWith('Wright AI Solutions: '), t);
  const actions = await readFile(new URL('../app/order/actions.js', import.meta.url), 'utf8');
  assert.match(actions, /smsOk: text\(fd, 'smsOk', 5\) === 'yes' \? \{ at: new Date\(\)\.toISOString\(\), words:/, 'the tick is saved with its time and the words agreed to');
});

test('the SMS program page shows both opt-in paths with every disclosure carriers ask for (10DLC 806)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const page = await readFile(new URL('../app/sms/page.js', import.meta.url), 'utf8');
  for (const words of [
    /\{SMS_LABEL\}/,
    /\{SMS_DISCLOSURE\}/,
    /\{SMS_CALL_SCRIPT\}/,
    /\{SMS_CONFIRM_ASK\}/,
    /\{SMS_WELCOME\}/,
    /\{SMS_STOP_REPLY\}/,
    /\{SMS_HELP_REPLY\}/,
    /Message frequency varies/,
    /Message and data rates may apply/,
    /href="\/privacy"/,
    /href="\/terms"/,
    /href="\/order"/,
    /will not be\s+shared with any third parties/,
  ])
    assert.match(page, words);
  assert.ok(existsSync(new URL('../public/sms/order-form-opt-in.png', import.meta.url)), 'the picture of the box reviewers are pointed to');
  const layout = await readFile(new URL('../app/layout.js', import.meta.url), 'utf8');
  assert.match(layout, /href="\/sms"/, 'linked from every page');
  const privacy = await readFile(new URL('../app/privacy/page.js', import.meta.url), 'utf8');
  assert.match(privacy, /href="\/sms"/);
  assert.match(privacy, /opt-in data and consent: this information will not be shared with any third parties/);
  const terms = await readFile(new URL('../app/terms/page.js', import.meta.url), 'utf8');
  for (const words of [/\{SMS_PROGRAM\}/, /Message frequency varies/, /Message and data rates may apply/, /reply STOP/, /reply HELP/]) assert.match(terms, words);
});

test("an open card page is used again only while it charges the order's price", async () => {
  const { samePrice } = await import('../lib/stripe.js');
  assert.equal(samePrice({ amount_subtotal: 4299 }, { price: 42.99 }), true);
  assert.equal(samePrice({ amount_subtotal: 4299 }, { price: 25.79 }), false); // the promo price was put on it since
  assert.equal(samePrice({}, { price: 25.79 }), true);
});
