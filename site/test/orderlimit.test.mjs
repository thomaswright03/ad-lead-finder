// The public order form's hourly limit and the clean-up of old unpaid website orders.
import assert from 'node:assert/strict';
import test from 'node:test';

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

test('the order form refuses the 11th try from one address in an hour, and only that address', async () => {
  const { ORDER_MAX, orderTooMany } = await import('../lib/loginLimit.js');
  const ip = `test-${Date.now()}-${Math.random()}`;
  for (let i = 0; i < ORDER_MAX; i += 1) assert.equal(await orderTooMany(ip), false, `try ${i + 1} is allowed`);
  assert.equal(await orderTooMany(ip), true);
  assert.equal(await orderTooMany(`${ip}-other`), false);
});

test('the promo box refuses the 21st check in ten minutes from one address, and only that address', async () => {
  const { PROMO_MAX, promoTooMany } = await import('../lib/loginLimit.js');
  const ip = `promo-${Date.now()}-${Math.random()}`;
  for (let i = 0; i < PROMO_MAX; i += 1) assert.equal(await promoTooMany(ip), false, `check ${i + 1} is allowed`);
  assert.equal(await promoTooMany(ip), true);
  assert.equal(await promoTooMany(`${ip}-other`), false);
});

test('only unpaid website orders older than a week are removed, with their files; call and text orders stay', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  const { sql, tables } = await import('../lib/db.js');
  const { purgeStaleUnpaid } = await import('../lib/store.js');
  await tables();
  const tag = `purge-${Date.now()}`;
  const mk = async (id, status, source, days) => {
    await sql`insert into orders (id, status, created_at, data) values (${id}, ${status}, now() - make_interval(days => ${days}), ${sql.json({ id, ...(source && { source }) })})`;
    await sql`insert into order_files (order_id, kind, name, media_type, data) values (${id}, 'ad', '1.png', 'image/png', ${Buffer.from('x')})`;
  };
  const ids = { oldWeb: `${tag}-a`, newWeb: `${tag}-b`, oldPaid: `${tag}-c`, oldText: `${tag}-d`, oldCall: `${tag}-e` };
  try {
    await mk(ids.oldWeb, 'unpaid', '', 8);
    await mk(ids.newWeb, 'unpaid', '', 2);
    await mk(ids.oldPaid, 'paid', '', 30);
    await mk(ids.oldText, 'unpaid', 'text', 30);
    await mk(ids.oldCall, 'unpaid', 'call', 30);
    await purgeStaleUnpaid();
    const left = (await sql`select id from orders where id like ${tag + '%'}`).map((r) => r.id).sort();
    assert.deepEqual(left, [ids.newWeb, ids.oldCall, ids.oldPaid, ids.oldText].sort());
    assert.equal((await sql`select 1 from order_files where order_id = ${ids.oldWeb}`).length, 0);
  } finally {
    await sql`delete from orders where id like ${tag + '%'}`;
  }
});
