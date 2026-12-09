import assert from 'node:assert/strict';
import test from 'node:test';

// A paid order can never go back to unpaid, and a second payment on a paid order is spotted.
// The database part needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('a stale copy of an unpaid order saved after the payment does not undo it', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { claimPaid, getOrder, newId, saveOrder } = await import('../lib/store.js');
  try {
    const order = { id: newId(), createdAt: new Date().toISOString(), status: 'unpaid', business: 'Stale Write Pools', package: 'quality', price: 31.99, email: 'p@example.com' };
    await saveOrder(order);
    const stale = await getOrder(order.id); // the pay link reads the order...
    const paid = await claimPaid({ ...stale, paidSession: 'cs_paid' }, 'stripe'); // ...the webhook marks it paid...
    assert.ok(paid);
    await saveOrder({ ...stale, checkoutId: 'cs_new' }); // ...and the pay link writes its old copy back
    const now = await getOrder(order.id);
    assert.equal(now.status, 'paid');
    assert.equal(now.paidBy, 'stripe');
    assert.equal(now.paidSession, 'cs_paid');
    assert.ok(now.paidAt);
    assert.equal(now.checkoutId, 'cs_new'); // the fields the write meant to change are saved
    // An unpaid order is still saved as written.
    const other = { ...order, id: newId(), status: 'unpaid' };
    await saveOrder(other);
    await saveOrder({ ...other, deal: '$20 off' });
    assert.equal((await getOrder(other.id)).deal, '$20 off');
    // Saving an order again never draws another customer number (it used to draw one per save, so
    // numbers skipped). Five saves; another test file may add an order or two at the same moment.
    const seq = async () => Number((await sql`select last_value from order_number_seq`)[0].last_value);
    const before = await seq();
    for (let i = 0; i < 5; i += 1) await saveOrder({ ...other, notes: `save ${i}` });
    assert.ok((await seq()) - before < 3, 'saving an existing order drew new order numbers');
    await sql`delete from orders where id in (${order.id}, ${other.id})`;
  } finally {
    await sql.end();
  }
});

test('a paid checkout on an order that is already paid is a second payment, unless it is the one that paid', async () => {
  const { secondPayment } = await import('../lib/paid.js');
  assert.equal(secondPayment({ paidSession: 'cs_1' }, 'cs_1'), false); // Stripe sent the same event again
  assert.equal(secondPayment({ paidSession: 'cs_1' }, 'cs_2'), true);
  assert.equal(secondPayment({ paidBy: 'marked by hand by Thomas' }, 'cs_2'), true);
  // Paid before the paying checkout was recorded: its latest checkout is the one that paid.
  assert.equal(secondPayment({ paidBy: 'stripe', checkoutId: 'cs_1' }, 'cs_1'), false);
  assert.equal(secondPayment({ paidBy: 'stripe', checkoutId: 'cs_1' }, 'cs_0'), true);
});
