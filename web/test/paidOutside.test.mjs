import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paidAmount, saleOrder } from '../lib/paidOutside.js';

test('the amount paid outside the app is a plain dollar amount', () => {
  assert.equal(paidAmount('40.25'), '40.25');
  assert.equal(paidAmount(' $40.25 '), '40.25');
  assert.equal(paidAmount('40'), '40.00');
  for (const bad of ['', '0', '0.00', '-5', '40.255', '4025.00', 'forty', '40,25', '1e3']) assert.equal(paidAmount(bad), null, bad);
});

test('a sale paid outside the app is a paid order for that lead at exactly what came in', () => {
  const lead = { id: 7, business: 'Clear View Windows', phone: '(480) 555-0100', email: 'owner@example.com', trade: 'window cleaning', city: 'Phoenix' };
  const o = saleOrder(lead, { amount: '40.25', how: 'Stripe payment link', pack: 'animated', by: 'Thomas', at: '2026-12-16T05:27:00.000Z' });
  assert.equal(o.leadId, '7');
  assert.equal(o.phone, '4805550100');
  assert.equal(o.price, '40.25');
  assert.equal(o.tax, '0.00');
  assert.equal(o.paidAt, '2026-12-16T05:27:00.000Z');
  assert.match(o.paidBy, /outside the app/);
  assert.deepEqual(o.paidOutside, { amount: '40.25', how: 'Stripe payment link', by: 'Thomas', at: '2026-12-16T05:27:00.000Z' });
  assert.equal(saleOrder(lead, { amount: '40.25', how: 'cash', pack: 'made-up', by: 'Thomas', at: 'x' }).package, 'animated');
});

test('recording a sale by hand is the owner only, starts no flyer and sends nothing', () => {
  const src = readFileSync(new URL('../lib/saleActions.js', import.meta.url), 'utf8');
  assert.match(src, /await requireOwner\(\)/);
  assert.match(src, /'done', now\(\), now\(\)/); // the flyer counts as made and sent, so no run picks it up and nothing is emailed
  assert.doesNotMatch(src, /startWorkflow|sendText|sendEmail|mailOwner/);
});
