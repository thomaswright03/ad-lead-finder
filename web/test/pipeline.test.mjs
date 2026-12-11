import test from 'node:test';
import assert from 'node:assert/strict';
import { dollars, stops, STEP_NAMES, WHO } from '../lib/pipelineWords.js';
import { placeOf, TABS } from '../lib/steps.js';

test('the strip has seven stops in the order a sale moves, and two of them are yours', () => {
  const s = stops({});
  assert.deepEqual(
    s.map((x) => x.name),
    ['Find leads', 'Call', 'First text', 'Order by text', 'Pay', 'Flyer made', 'Payout'],
  );
  assert.deepEqual(
    s.filter((x) => x.who === 'you').map((x) => x.key),
    ['call', 'payout'],
  );
  assert.ok(s.every((x) => WHO[x.who] && x.href && x.line && x.alert === null));
});

test('each stop says what is there now, and flags only what needs you', () => {
  const s = Object.fromEntries(
    stops({ newToday: 9, toCall: 1, dncDue: 3, waiting: 2, talking: 1, needsYou: 1, payLink: 1, making: 0, stuck: 2, sent: 4, owedCents: 1296 }).map((x) => [x.key, x]),
  );
  assert.equal(s.find.line, '9 new today');
  assert.equal(s.call.line, '1 to call');
  assert.equal(s.call.alert.text, '3 to check');
  assert.equal(s.call.alert.href, '/dnc');
  assert.match(s.call.alert.more, /Do Not Call/);
  assert.equal(s.text.line, '2 waiting for an answer');
  assert.equal(s.order.line, '1 talking with the bot');
  assert.deepEqual(s.order.alert, { text: '1 needs you', href: '/bot' });
  assert.equal(s.pay.line, '1 has the pay link');
  assert.equal(s.flyer.line, '4 sent in 30 days');
  assert.deepEqual(s.flyer.alert, { text: '2 orders need you', href: '/flyers' });
  assert.equal(s.payout.line, '$12.96 to pay out');
  assert.equal(stops({ making: 1, owedCents: 500 }, { owner: false })[5].line, '1 being made');
  assert.equal(stops({ owedCents: 500 }, { owner: false })[6].line, '$5 coming to you');
  assert.equal(dollars(0), '$0');
  assert.deepEqual([s.payout.value, s.payout.unit, s.call.value, s.call.unit], ['$12.96', 'to pay out', '1', 'to call']);
});

test('every stop opens its own place, and the three texting stops each open their own list', () => {
  const s = stops({});
  assert.deepEqual(
    s.map((x) => x.href),
    ['/leads?step=new', '/', '/texts?step=waiting', '/texts?step=talking', '/texts?step=pay', '/flyers', '/payouts'],
  );
  assert.equal(new Set(s.map((x) => x.href)).size, 7);
  for (const x of s) {
    const step = /step=(\w+)/.exec(x.href)?.[1];
    if (step) assert.ok(STEP_NAMES[step], step);
  }
});

test("the app is the seven steps plus Results (and Bottleneck, My profile, Leadership, the owner's Settings, and Get Started), and every older page sits under one of them", () => {
  assert.deepEqual(Object.keys(TABS), [...stops({}).map((x) => x.key), 'results', 'bottleneck', 'profile', 'leadership', 'settings', 'help']);
  for (const x of stops({}))
    assert.ok(
      TABS[x.key].some(([, , href]) => href === x.href),
      `${x.name} opens one of its own tabs`,
    );
  const keys = Object.values(TABS)
    .flat()
    .map(([key]) => key);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(['calls', 'messages', 'dnc', 'leads', 'import', 'texts', 'bot', 'payouts', 'report', 'records'].map(placeOf), [
    'call',
    'call',
    'call',
    'find',
    'find',
    'text',
    'order',
    'payout',
    'results',
    'results',
  ]);
  assert.equal(placeOf('nothing'), 'call');
  assert.equal(placeOf('settings'), 'settings');
  assert.equal(placeOf('profile'), 'profile');
  assert.equal(placeOf('start'), 'help');
});
