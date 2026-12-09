import test from 'node:test';
import assert from 'node:assert/strict';
import { shape, SLICES } from '../lib/callStats.js';
import { CALL_FLOW, OUTCOMES } from '../lib/outcomes.js';

test('every button on the call card has its own slice of the pie', () => {
  const slices = SLICES.map(([k]) => k);
  for (const key of CALL_FLOW.flatMap((g) => g.items)) assert.ok(slices.includes(key), `${key} has a slice`);
  assert.equal(new Set(SLICES.map(([, slot]) => slot)).size, SLICES.length, 'no two cards share a colour');
});

const data = {
  // Every call button tapped, by who tapped it.
  taps: [
    { outcome: 'interested', by: 'Mike', n: 4 },
    { outcome: 'buy_now', by: 'Mike', n: 1 },
    { outcome: 'no_answer', by: 'Mike', n: 10 },
    { outcome: 'voicemail', by: 'mike', n: 5 },
    { outcome: 'interested', by: 'Sara', n: 1 },
    { outcome: 'not_interested', by: 'Sara', n: 3 },
    { outcome: 'disconnected', by: 'Sara', n: 1 },
    { outcome: 'no_answer', by: 'Bot', n: 7 }, // never a salesperson
    { outcome: 'note', by: 'Sara', n: 9 }, // a note is not a call
  ],
  // How each called lead ended.
  finals: [
    { outcome: 'interested', n: 5 },
    { outcome: 'buy_now', n: 1 },
    { outcome: 'not_interested', n: 3 },
    { outcome: 'no_answer', n: 8 },
    { outcome: 'disconnected', n: 1 },
    { outcome: 'callback', n: 2 },
  ],
  warm: [
    { lead_id: 1, by: 'Mike' },
    { lead_id: 2, by: 'Mike' },
    { lead_id: 3, by: 'Mike' },
    { lead_id: 4, by: 'Mike' },
    { lead_id: 4, by: 'MIKE' }, // the same person, the same lead: counted once
    { lead_id: 5, by: 'Sara' },
  ],
  paid: [
    { lead_id: 1, owner: 'Mike', price: 19.19 },
    { lead_id: 2, owner: 'Mike', price: 38.99 },
    { lead_id: 5, owner: 'Sara', price: 14.99 },
    { lead_id: 9, owner: 'Sara', price: 14.99 }, // a sale on a lead nobody marked warm
    { lead_id: null, owner: 'Sara', price: 19.19 }, // credited by promo code, no lead
  ],
  uncalled: 6,
};

test('the pie: each final card as a share of the leads called, older buttons folded together', () => {
  const s = shape(data);
  assert.equal(s.called, 20);
  assert.equal(s.uncalled, 6);
  assert.deepEqual(
    s.pie.map((p) => [p.key, p.n, p.pct]),
    [
      ['interested', 5, 25],
      ['not_interested', 3, 15],
      ['buy_now', 1, 5],
      ['disconnected', 1, 5],
      ['no_answer', 8, 40],
      ['other', 2, 10],
    ],
  );
  assert.equal(s.pie[0].label, OUTCOMES.interested.label);
  assert.equal(s.pie.at(-1).label, 'Older buttons');
  assert.equal(
    s.pie.reduce((a, p) => a + p.n, 0),
    s.called,
  );
});

test('how often someone answers: answered taps out of all call taps, notes left out', () => {
  const s = shape(data);
  assert.deepEqual(s.answer, { answered: 9, total: 32, pct: 28 });
});

test('closing rate: warm leads that paid, overall and for each person', () => {
  const s = shape(data);
  assert.deepEqual(s.close, { bought: 3, warm: 5, pct: 60 });
  assert.deepEqual(
    s.people.map((p) => [p.name, p.closed, p.warm, p.closePct]),
    [
      ['Sara', 1, 1, 100],
      ['Mike', 2, 4, 50],
    ],
  );
});

test('the three leaderboards: most calls, best close rate, most sales', () => {
  const s = shape(data);
  assert.deepEqual(
    s.boards.calls.map((p) => [p.name, p.calls]),
    [
      ['Mike', 20],
      ['Sara', 5],
    ],
  );
  assert.deepEqual(
    s.boards.close.map((p) => [p.name, p.closePct]),
    [
      ['Sara', 100],
      ['Mike', 50],
    ],
  );
  assert.deepEqual(
    s.boards.sales.map((p) => [p.name, p.sales, Number(p.revenue.toFixed(2))]),
    [
      ['Sara', 3, 49.17],
      ['Mike', 2, 58.18],
    ],
  );
  assert.ok(!s.boards.calls.some((p) => /bot/i.test(p.name)), 'the bot is not on a leaderboard');
});

test('nothing logged yet: no slices, no rates, empty boards', () => {
  const s = shape({});
  assert.deepEqual([s.called, s.pie, s.answer.pct, s.close.pct], [0, [], null, null]);
  assert.deepEqual([s.people, s.boards.calls, s.boards.close, s.boards.sales], [[], [], [], []]);
});

test('the time filter: week, month, year, all time; anything else is all time', async () => {
  const { rangeOf } = await import('../lib/callStats.js');
  assert.deepEqual(
    ['week', 'month', 'year', 'all', 'nonsense', undefined].map((r) => rangeOf(r)[2]),
    [7, 30, 365, null, null, null],
  );
});

test('a warm lead in the range counts as closed even when it paid outside the range; sales count only in the range', () => {
  const s = shape({ warm: [{ lead_id: 1, by: 'Mike' }], paid: [], bought: [1] });
  assert.deepEqual(s.close, { bought: 1, warm: 1, pct: 100 });
  assert.deepEqual(s.boards.sales, []);
});
