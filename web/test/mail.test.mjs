import test from 'node:test';
import assert from 'node:assert/strict';
import { OWNER_KINDS, mailOwner, orderAgreedMail } from '../lib/mail.js';

test('the order email says who agreed to buy, what, and that nothing is paid yet', () => {
  const m = orderAgreedMail(
    { business: 'Ace Fence', phone: '(602) 555-0142' },
    'AI took an order by text: order 20261208-abc (Animated flyer, $25.79 with promo code FLYER40; flyer goes to ace@example.com). Waiting for payment.',
    'Your total is $25.79. Pay here: https://wrightaisolutions.org/pay/20261208-abc',
  );
  assert.equal(m.subject, 'Order agreed: Ace Fence (waiting for payment)');
  for (const part of [
    'Ace Fence agreed to buy by text',
    'The order: order 20261208-abc (Animated flyer',
    'ace@example.com',
    'Pay here: https://wrightaisolutions.org/pay/20261208-abc',
    '/texts?c=6025550142',
    'another email when they do',
  ]) {
    assert.ok(m.text.includes(part), part);
  }
  assert.ok(!m.text.includes('AI took an order'));
  assert.ok(orderAgreedMail({}, '', 'x').subject.startsWith('Order agreed: A lead'));
});

test('only the sign-in code and a crisis text are emailed to the owner (Thomas, 2026-12-15)', async () => {
  const before = { ...process.env };
  Object.assign(process.env, { RESEND_API_KEY: 're_test', EMAIL_FROM: 'Bot <bot@example.com>', BOT_ALERT_TO: 'owner@example.com' });
  const calls = [];
  const post = async (url, opts) => {
    calls.push([url, JSON.parse(opts.body)]);
    return { ok: true };
  };
  // Order agreed / pay link sent, the daily report, job alerts: never emailed.
  assert.equal(await mailOwner(orderAgreedMail({ business: 'Ace Fence', phone: '6025550142' }, 'note', 'text'), post), false);
  assert.equal(await mailOwner({ subject: 'Bot report', text: 'x' }, post), false);
  assert.equal(calls.length, 0);
  assert.equal(await mailOwner({ kind: 'sign-in', subject: 'Your sign-in code: 123456', text: 'x' }, post), true);
  assert.equal(await mailOwner({ kind: 'crisis', subject: 'READ NOW', text: 'x' }, post), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'https://api.resend.com/emails');
  assert.deepEqual(calls[0][1].to, ['owner@example.com']);
  assert.deepEqual([...OWNER_KINDS].sort(), ['crisis', 'sign-in']);
  for (const k of ['RESEND_API_KEY', 'EMAIL_FROM', 'BOT_ALERT_TO']) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});
