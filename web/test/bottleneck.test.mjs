// The Bottleneck page's sums (lib/bottleneckRules.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { clean, flow, PRICES, START, verdict } from '../lib/bottleneckRules.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

test('the smaller of leads and texts a day is the bottleneck, and more of the other adds nothing', () => {
  const few = flow({ ...START, leads: 12, texts: 20 });
  assert.equal(few.pinch, 'leads');
  assert.equal(few.out, 12);
  near(few.month, (12 / 25) * 19.19 * 30);
  near(few.unlocked, (20 / 25) * 19.19 * 30);
  assert.equal(few.worth.texts, 0);
  near(few.worth.leads, (30 / 25) * 19.19);

  const busy = flow({ ...START, leads: 60, texts: 20 });
  assert.equal(busy.pinch, 'texts');
  assert.equal(busy.idle, 40);
  assert.equal(busy.worth.leads, 0);

  const even = flow(START);
  assert.equal(even.pinch, '');
  assert.equal(even.needed, 435);
  assert.equal(even.reached, false);
});

test('the headline names the bottleneck, or says the goal is covered', () => {
  assert.match(verdict({ ...START, leads: 12 }).title, /New leads per day is capping you at \$276 a month/);
  assert.match(verdict({ ...START, leads: 60 }).title, /Texts sent per day is capping you at \$461 a month/);
  assert.equal(verdict(START).label, 'No pinch');
  const done = verdict({ ...START, goal: 400 });
  assert.equal(done.tone, 'ok');
  assert.equal(done.label, 'Goal covered');
});

test('saved numbers that are missing, zero or not numbers fall back to the starting guesses', () => {
  assert.deepEqual(clean(null), START);
  assert.deepEqual(clean({ leads: 0, texts: 'x', perSale: -3, price: NaN, goal: '8000' }), { ...START, goal: 8000 });
  assert.equal(clean({ perSale: 0.2 }).perSale, 1);
  assert.equal(flow({ ...START, perSale: 1 }).worth.perSale, 0);
});

test('the price picker matches prices.json', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../../prices.json', import.meta.url), 'utf8');
  for (const [, price] of PRICES) assert.ok(text.includes(String(price)), `${price} is in prices.json`);
});
