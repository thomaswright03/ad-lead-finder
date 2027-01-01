import test from 'node:test';
import assert from 'node:assert/strict';
import { callOrderData, callOrderSummary, callPackage, CALL_PACKAGES, newOrderId, orderNo, payLink, readCallOrder } from '../lib/callOrder.js';
import { CALL_FLOW, CALL_HINTS, CLOSING, MISSES, OUTCOMES } from '../lib/outcomes.js';
import { callOrderMail, mailCustomer, payLinkMail } from '../lib/mail.js';
import { PRICE_LIST } from '../lib/prices.js';

const form = (o) => ({ get: (k) => o[k] });
const lead = { id: 42, business: 'Ace Fence', phone: '602-555-0142', city: 'Mesa', page_url: 'https://facebook.com/acefence' };
const good = { package: 'animated', email: ' Owner@AceFence.com ', service: 'Cedar fence installs', priceInfo: 'From $29 a foot', deal: '', notes: '' };

test('the call card shows exactly the buttons Thomas listed, in his order', () => {
  const labels = (id) => CALL_FLOW.find((f) => f.id === id).items.map((k) => OUTCOMES[k].label);
  assert.deepEqual(
    CALL_FLOW.map((f) => f.title),
    ['Answered', "Didn't Answer"],
  );
  assert.deepEqual(labels('answered'), ['Wants to buy now', 'Interested', 'Requested an email', 'Not Interested', 'Wrong Number', 'AI/Robot answered', 'DO NOT CONTACT AGAIN']);
  assert.deepEqual(labels('missed'), ['Disconnected Number', 'Rang and no answer', "Didn't ring (straight to voicemail)"]);
  for (const key of [...CALL_FLOW.flatMap((f) => f.items), ...CLOSING]) assert.ok(OUTCOMES[key] && CALL_HINTS[key], key);
});

test('what each call outcome does to the lead', () => {
  assert.equal(OUTCOMES.do_not_call.status, 'do_not_call'); // the no-call list (no_contact trigger)
  assert.deepEqual([OUTCOMES.disconnected.status, OUTCOMES.disconnected.follow], ['bad_number', null]);
  assert.deepEqual([OUTCOMES.wrong_number.status, OUTCOMES.wrong_number.follow], ['bad_number', null]);
  assert.deepEqual([OUTCOMES.robot.status, OUTCOMES.robot.follow], ['attempted', 1]);
  assert.ok(MISSES.includes('robot'), 'a machine picking up counts toward the five tries');
  assert.ok(!MISSES.includes('disconnected'));
  assert.equal(OUTCOMES.buy_now.status, 'interested');
});

test('an order form from a call is read and cleaned', () => {
  const { order } = readCallOrder(form(good));
  assert.deepEqual(order, { package: 'animated', email: 'owner@acefence.com', service: 'Cedar fence installs', priceInfo: 'From $29 a foot', deal: '', notes: '' });
  assert.equal(readCallOrder(form({ ...good, package: 'gold' })).field, 'package');
  assert.equal(readCallOrder(form({ ...good, email: 'not an email' })).field, 'email');
  assert.equal(readCallOrder(form({ ...good, service: '  ' })).field, 'service');
});

test('a card number typed into the order form is refused', () => {
  const r = readCallOrder(form({ ...good, notes: 'card 4242 4242 4242 4242 exp 12/29' }));
  assert.match(r.error, /card number/);
  assert.equal(r.order, undefined);
  assert.ok(readCallOrder(form({ ...good, notes: 'call back at 602-555-0142 after 3' })).order);
});

test('the saved order has the shape the website and the bot save, at the website price unless the promo is ticked', () => {
  const { order } = readCallOrder(form(good));
  const id = newOrderId(new Date('2026-12-08T22:00:00Z'));
  assert.match(id, /^20261208-[0-9a-f]{32}$/);
  const data = callOrderData({ id, lead, order, promo: true, code: 'mike10', by: 'Mike', now: new Date('2026-12-08T22:00:00Z') });
  const listed = PRICE_LIST.packages.find((p) => p.id === 'animated');
  assert.equal(data.price, listed.promo);
  assert.equal(data.fullPrice, listed.full);
  assert.deepEqual(
    [data.status, data.source, data.leadId, data.promo, data.takenBy, data.business, data.phone, data.area, data.email],
    ['unpaid', 'call', '42', 'MIKE10', 'Mike', 'Ace Fence', '602-555-0142', 'Mesa', 'owner@acefence.com'],
  );
  assert.deepEqual([data.adFiles, data.photoFiles], [[], []]);
  assert.equal(callOrderData({ id, lead, order, promo: true }).promo, PRICE_LIST.promo.code);
  const usual = callOrderData({ id, lead, order, code: 'mike10' });
  assert.deepEqual([usual.price, usual.fullPrice, usual.promo], [listed.full, listed.full, '']);
  assert.match(callOrderSummary(usual, 1007), /\(Animated flyer, \$39\.99; advertises/);
  assert.equal(payLink(id), `https://wrightaisolutions.org/pay/${id}`);
  assert.equal(orderNo(1007, id), 'WAS-1007');
  assert.equal(
    callOrderSummary(data, 1007),
    `order WAS-1007 (Animated flyer, $${listed.promo.toFixed(2)} with promo code MIKE10; advertises: Cedar fence installs; price to show: From $29 a foot; flyer goes to owner@acefence.com)`,
  );
});

test('only the Animated packages can be ordered: Quality is no longer sold (Thomas, 2026-12-17)', () => {
  assert.deepEqual(
    CALL_PACKAGES.map((p) => p.id),
    ['animated', 'animated-3'],
  );
  assert.throws(() => callPackage('gold'), /price list/);
  assert.throws(() => callPackage('quality'), /price list/);
  assert.equal(readCallOrder(form({ ...good, package: 'quality' })).field, 'package');
});

test('the pay link email to the customer: the price, the link, never "discount"', () => {
  const { order } = readCallOrder(form({ ...good, package: 'animated-3' }));
  const data = callOrderData({ id: '20261208-abc', lead, order, promo: true });
  const pkg = callPackage('animated-3');
  const m = payLinkMail(data, { number: 1007, link: payLink(data.id), name: pkg.name });
  const usual = payLinkMail(callOrderData({ id: 'x', lead, order }), { link: payLink('x'), name: pkg.name }).text;
  assert.ok(usual.includes('3 animated flyers for Ace Fence: $59.99, plus') && !/promo/i.test(usual));
  assert.equal(m.to, 'owner@acefence.com');
  assert.equal(m.subject, 'Your pay link from Wright AI Solutions (order WAS-1007)');
  for (const part of [
    '3 animated flyers for Ace Fence: $52.19 with your promo code FLYER40 (website price $59.99)',
    'Pay here: https://wrightaisolutions.org/pay/20261208-abc',
    'never ask for a card number',
    'Your flyers are made',
  ]) {
    assert.ok(m.text.includes(part), part);
  }
  assert.doesNotMatch(m.text, /discount|percent|% off|sale\b/i);
});

test('the pay link email goes to the customer through Resend, and a failure is reported, not thrown', async () => {
  const before = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
  const mail = { to: 'owner@acefence.com', subject: 's', text: 't' };
  process.env.RESEND_API_KEY = 're_test';
  process.env.EMAIL_FROM = 'Wright AI Solutions <orders@example.com>';
  const calls = [];
  const post = async (url, opts) => {
    calls.push([url, JSON.parse(opts.body)]);
    return { ok: true };
  };
  assert.equal(await mailCustomer(mail, post), true);
  assert.deepEqual(calls[0][1].to, ['owner@acefence.com']);
  assert.equal(
    await mailCustomer(mail, async () => {
      throw new Error('down');
    }),
    false,
  );
  process.env.RESEND_API_KEY = '';
  assert.equal(await mailCustomer(mail, post), false);
  process.env.RESEND_API_KEY = before.key || '';
  process.env.EMAIL_FROM = before.from || '';
});

test('the email to the owner about an order taken on a call', () => {
  const m = callOrderMail({ id: 42, ref: 'a'.repeat(32), business: 'Ace Fence' }, 'order WAS-1007 (Quality flyer)', {
    by: 'Mike',
    link: 'https://wrightaisolutions.org/pay/x',
    emailed: true,
  });
  assert.equal(m.subject, 'Order agreed: Ace Fence (waiting for payment)');
  for (const part of [
    'Ace Fence ordered on a call with Mike',
    'The order: order WAS-1007 (Quality flyer)',
    'The pay link was emailed to them: https://wrightaisolutions.org/pay/x',
    `/leads/${'a'.repeat(32)}`,
  ])
    assert.ok(m.text.includes(part), part);
  assert.ok(callOrderMail({}, 's', { emailed: false }).text.includes('NOT emailed'));
});
