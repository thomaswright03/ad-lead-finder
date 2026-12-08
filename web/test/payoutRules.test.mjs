import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditFor, dollars, monthOf, nameKey, WINDOW_DAYS } from '../lib/payoutRules.js';

const day = 86400000;
const paidAt = '2026-12-20T18:00:00Z';
const paid = new Date(paidAt).getTime();
const ago = (days) => new Date(paid - days * day).toISOString();
const mike = { key: 'mike', name: 'Mike', rate: 45, code: 'MIKE40', active: true };
const sam = { key: 'sam', name: 'Sam', rate: 30, code: null, active: true };
const people = [mike, sam];

test('the person who worked the lead earns on its order', () => {
  const c = creditFor({ order: { paidAt }, lead: { owner: 'Mike', owner_since: ago(10), owner_at: ago(3) }, people });
  assert.equal(c.person.key, 'mike');
  assert.equal(c.basis, 'lead');
});

test('the name matches whatever the capitals and spaces', () => {
  assert.equal(nameKey('  MIKE   Jones '), 'mike jones');
  assert.ok(creditFor({ order: { paidAt }, lead: { owner: ' MIKE ', owner_since: ago(2), owner_at: ago(1) }, people }));
});

test('no credit when their last call or text was longer ago than the window', () => {
  const lead = { owner: 'Mike', owner_since: ago(200), owner_at: ago(WINDOW_DAYS + 1) };
  assert.equal(creditFor({ order: { paidAt }, lead, people }), null);
  lead.owner_at = ago(WINDOW_DAYS - 1);
  assert.ok(creditFor({ order: { paidAt }, lead, people }));
});

test('no credit for a lead first worked after the customer already paid', () => {
  const lead = { owner: 'Mike', owner_since: ago(-1), owner_at: ago(-1) };
  assert.equal(creditFor({ order: { paidAt }, lead, people }), null);
});

test('a call logged after the payment does not undo a lead worked before it', () => {
  const lead = { owner: 'Mike', owner_since: ago(5), owner_at: ago(-2) };
  assert.equal(creditFor({ order: { paidAt }, lead, people }).basis, 'lead');
});

test('their own promo code earns when the order has no lead of theirs', () => {
  assert.equal(creditFor({ order: { paidAt, promo: 'mike40' }, lead: undefined, people }).basis, 'code');
  assert.equal(creditFor({ order: { paidAt, promo: 'FLYER40' }, lead: undefined, people }), null);
  assert.equal(creditFor({ order: { paidAt, promo: '' }, lead: undefined, people }), null);
});

test('the lead comes before the code', () => {
  const c = creditFor({ order: { paidAt, promo: 'MIKE40' }, lead: { owner: 'Sam', owner_since: ago(9), owner_at: ago(2) }, people });
  assert.equal(c.person.key, 'sam');
});

test('a stale lead falls back to the code on the order', () => {
  const c = creditFor({ order: { paidAt, promo: 'MIKE40' }, lead: { owner: 'Sam', owner_since: ago(300), owner_at: ago(200) }, people });
  assert.equal(c.person.key, 'mike');
});

test('nobody earns on an unpaid order, a lead worked by someone not set up, or a person turned off', () => {
  assert.equal(creditFor({ order: {}, lead: { owner: 'Mike', owner_since: ago(2), owner_at: ago(1) }, people }), null);
  assert.equal(creditFor({ order: { paidAt }, lead: { owner: 'Thomas', owner_since: ago(2), owner_at: ago(1) }, people }), null);
  const off = [{ ...mike, active: false }];
  assert.equal(creditFor({ order: { paidAt, promo: 'MIKE40' }, lead: { owner: 'Mike', owner_since: ago(2), owner_at: ago(1) }, people: off }), null);
  assert.equal(creditFor({ order: { paidAt }, lead: { owner: 'Mike', owner_since: ago(2), owner_at: ago(1) }, people: [{ ...mike, rate: 0 }] }), null);
});

test('months follow Phoenix time and money is shown to the cent', () => {
  assert.equal(monthOf('2027-01-01T05:00:00Z'), '2026-12');
  assert.equal(monthOf('2027-01-01T08:00:00Z'), '2027-01');
  assert.equal(dollars(864), '$8.64');
  assert.equal(dollars(0), '$0.00');
});
