import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_PRICES, payOrderIn, pricesIn } from '../lib/moneyAskedRules.js';

// "Money asked for" on Results (Thomas, 2026-12-15): only texts that name one of our prices count.

test('only price-list amounts are asks, in the order the text names them', () => {
  assert.ok(ASK_PRICES.includes('25.79') && ASK_PRICES.includes('31.99'));
  assert.deepEqual(pricesIn('Do you want this flyer?'), []);
  assert.deepEqual(pricesIn('Do you want this flyer for $25.79?'), ['25.79']);
  assert.deepEqual(pricesIn('Quality $19.19 (3 for $38.99)'), ['19.19', '38.99']);
  assert.deepEqual(pricesIn('So your $50.00 off deal goes on it, and it is $25.79'), ['25.79']);
  assert.equal(payOrderIn(`pay here: https://wrightaisolutions.org/pay/20261215-${'a'.repeat(32)}`), `20261215-${'a'.repeat(32)}`);
  assert.equal(payOrderIn('no link'), null);
});

// Needs a throwaway Postgres (CI starts one): TEST_DATABASE_URL=postgresql://... npm test
const url = process.env.TEST_DATABASE_URL;

test('each ask counts once: a pay link plus its reminder is one order, a price list is one offer', { skip: !url && 'TEST_DATABASE_URL not set' }, async () => {
  process.env.DATABASE_URL = url;
  const { sql } = await import('../lib/db.js');
  const { moneyAsked } = await import('../lib/moneyAsked.js');
  const n = String(Date.now()).slice(-6);
  const [a, b, c, d, e] = ['1', '2', '3', '4', '5'].map((x) => `480${x}${n}`);
  const id = `20261215-${n.padEnd(32, 'f')}`;
  const link = `https://wrightaisolutions.org/pay/${id}`;
  try {
    await moneyAsked({ phones: [a] });
    await sql`insert into orders (id, data) values (${id}, ${sql.json({ price: 25.79, package: 'animated' })})`;
    await sql`insert into texts (phone, direction, body) values
      (${a}, 'out', 'Animated is $25.79, or 3 for $52.19'),
      (${a}, 'out', ${`Your flyer is made: Animated flyer, $25.79 (40% off). Pay here: ${link}`}),
      (${a}, 'out', ${`Just a reminder, your pay link: ${link}`}),
      (${b}, 'out', 'Quality is $19.19 (3 for $38.99)'),
      (${b}, 'out', 'Want the 3 for $38.99?'),
      (${c}, 'out', 'Do you want this flyer?'),
      (${d}, 'in', 'Would you do it for $19.19?'),
      (${e}, 'out', 'Got it, your $50.00 off deal goes on the flyer')`;
    const got = await moneyAsked({ phones: [a, b, c, d, e] });
    assert.deepEqual(got, { total: 25.79 + 19.19, orders: 1, offers: 1 });
  } finally {
    await sql`delete from texts where phone = any(${`{${[a, b, c, d, e].join(',')}}`}::text[])`;
    await sql`delete from orders where id = ${id}`;
  }
});
