import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditFor, dollars, EARNS, KINDS, monthOf, nameKey } from '../lib/payoutRules.js';

// Thomas's own examples: the sale is paid at 1:30 PM.
const paidAt = '2026-12-08T13:30:00-07:00';
const at = (clock) => `2026-12-08T${clock}:00-07:00`;
const mike = { key: 'mike', name: 'Mike', rate: 45, code: 'MIKE40', active: true };
const sam = { key: 'sam', name: 'Sam', rate: 30, code: null, active: true };
const people = [mike, sam];

test('a text at 1:22 PM earns on a sale paid at 1:30 PM', () => {
  const c = creditFor({ order: { paidAt }, touches: [{ person: 'Mike', kind: 'text', at: at('13:22') }], people });
  assert.equal(c.person.key, 'mike');
  assert.equal(c.basis, 'lead');
  assert.equal(c.kind, 'text');
});

test('a text at 1:40 PM does not earn on a sale paid at 1:30 PM', () => {
  assert.equal(creditFor({ order: { paidAt }, touches: [{ person: 'Mike', kind: 'text', at: at('13:40') }], people }), null);
});

test('the exact moment counts: one second before earns, the same instant does not', () => {
  const touch = (t) => [{ person: 'Mike', kind: 'call', at: t }];
  assert.ok(creditFor({ order: { paidAt }, touches: touch('2026-12-08T13:29:59-07:00'), people }));
  assert.equal(creditFor({ order: { paidAt }, touches: touch(paidAt), people }), null);
});

test('importing the lead earns with no time limit, even if he never texts it', () => {
  const c = creditFor({ order: { paidAt }, touches: [{ person: 'Mike', kind: 'import', at: '2024-01-05T09:00:00-07:00' }], people });
  assert.equal(c.person.key, 'mike');
  assert.equal(c.kind, 'import');
});

test('what the owner did on the lead does not take the sale away', () => {
  const touches = [
    { person: 'Thomas', kind: 'import', at: at('08:00') },
    { person: 'Thomas', kind: 'call', at: at('09:00') },
    { person: 'Mike', kind: 'call', at: at('13:00') },
  ];
  assert.equal(creditFor({ order: { paidAt }, touches, people }).person.key, 'mike');
});

test('the name matches whatever the capitals and spaces', () => {
  assert.equal(nameKey('  MIKE   Jones '), 'mike jones');
  assert.ok(creditFor({ order: { paidAt }, touches: [{ person: ' MIKE ', kind: 'call', at: at('10:00') }], people }));
});

test('two earning people on one lead: the first one earns, unless the owner gave it to the other', () => {
  const touches = [
    { person: 'Sam', kind: 'call', at: at('09:00') },
    { person: 'Mike', kind: 'text', at: at('10:00') },
  ];
  assert.equal(creditFor({ order: { paidAt }, touches, people }).person.key, 'sam');
  const given = [...touches, { person: 'Mike', kind: 'given', at: at('11:00') }];
  assert.equal(creditFor({ order: { paidAt }, touches: given, people }).person.key, 'mike');
  const late = [...touches, { person: 'Mike', kind: 'given', at: at('14:00') }];
  assert.equal(creditFor({ order: { paidAt }, touches: late, people }).person.key, 'sam');
});

test('a note, an edit or handing a chat back to the bot keeps his name on the lead but does not earn', () => {
  for (const kind of ['note', 'edit', 'takeover']) {
    assert.equal(creditFor({ order: { paidAt }, touches: [{ person: 'Mike', kind, at: at('09:00') }], people }), null, kind);
  }
  assert.deepEqual(EARNS, ['import', 'call', 'text', 'given']);
});

test("only the first order of a business earns: a repeat order is the owner's", () => {
  const touches = [{ person: 'Mike', kind: 'import', at: at('09:00') }];
  assert.ok(creditFor({ order: { paidAt }, touches, people, repeat: false }));
  assert.equal(creditFor({ order: { paidAt }, touches, people, repeat: true }), null);
  assert.equal(creditFor({ order: { paidAt, promo: 'MIKE40' }, touches: [], people, repeat: true }), null);
});

test('their own promo code earns when their name is not on the lead', () => {
  assert.equal(creditFor({ order: { paidAt, promo: 'mike40' }, touches: [], people }).basis, 'code');
  assert.equal(creditFor({ order: { paidAt, promo: 'FLYER40' }, touches: [], people }), null);
  assert.equal(creditFor({ order: { paidAt, promo: '' }, people }), null);
});

test('a name on the lead comes before the code on the order', () => {
  const c = creditFor({ order: { paidAt, promo: 'MIKE40' }, touches: [{ person: 'Sam', kind: 'call', at: at('09:00') }], people });
  assert.equal(c.person.key, 'sam');
});

test('nobody earns on an unpaid order, or a person who is turned off or has no share', () => {
  const touches = [{ person: 'Mike', kind: 'call', at: at('09:00') }];
  assert.equal(creditFor({ order: {}, touches, people }), null);
  assert.equal(creditFor({ order: { paidAt, promo: 'MIKE40' }, touches, people: [{ ...mike, active: false }] }), null);
  assert.equal(creditFor({ order: { paidAt }, touches, people: [{ ...mike, rate: 0 }] }), null);
});

test('every kind of action has words for the Payouts page', () => {
  for (const kind of ['import', 'call', 'text', 'note', 'takeover', 'edit', 'given']) assert.ok(KINDS[kind]);
});

test('months follow Phoenix time and money is shown to the cent', () => {
  assert.equal(monthOf('2027-01-01T05:00:00Z'), '2026-12');
  assert.equal(monthOf('2027-01-01T08:00:00Z'), '2027-01');
  assert.equal(dollars(864), '$8.64');
  assert.equal(dollars(0), '$0.00');
});

test('a lead that went back to the pool sells for the person who had it at the moment of sale (Thomas, 2026-12-10)', () => {
  const touches = [
    { person: 'Sam', kind: 'call', at: at('08:00') },
    { person: 'Sam', kind: 'released', at: at('09:00') },
    { person: 'Mike', kind: 'call', at: at('10:00') },
  ];
  assert.equal(creditFor({ order: { paidAt }, touches, people }).person.key, 'mike');
  // Back in the pool and nobody called it since: nobody earns on the lead (a promo code still can).
  assert.equal(creditFor({ order: { paidAt }, touches: touches.slice(0, 2), people }), null);
  // Released after the sale changes nothing.
  const after = [
    { person: 'Sam', kind: 'call', at: at('08:00') },
    { person: 'Sam', kind: 'released', at: at('14:00') },
  ];
  assert.equal(creditFor({ order: { paidAt }, touches: after, people }).person.key, 'sam');
  assert.ok(!EARNS.includes('released'));
});
