import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POINTS, pointOf, shapeSteps, share } from '../lib/textStepsRules.js';

test('each of our texts lands on the point of the conversation it asks', () => {
  assert.equal(pointOf('Is this pho legend?'), 1);
  assert.equal(pointOf("got it, you won't get any more texts from me. have a great day."), 1);
  assert.equal(pointOf('I make animated flyers for businesses to post on their social media. Which of these templates stands out to you the most?'), 2);
  assert.equal(pointOf('Hey acme, here they are', true), 2);
  assert.equal(pointOf('Nice pick. Are fence installs your main thing right now? And is your company running any promos or specials?'), 3);
  assert.equal(pointOf("What's a good email for you? And just making sure, is Ace Fence a good name to put on it?"), 4);
  assert.equal(pointOf('Thanks. Last thing: are you good with the 1 animated flyer, or do you want 3 different ones?'), 5);
  // the pay-link text mentions email but asks for none
  assert.equal(pointOf("Your flyer is made and ready to go. Pay here and we'll email it to a@b.com right away: https://x.test/p"), 1);
  assert.equal(pointOf('¿Cuál de estos le gusta más?'), 2);
});

test('a row for every point, the worst one, the pay link and both nudges', () => {
  const out = shapeSteps({
    texted: 40,
    links: 3,
    paid: 1,
    steps: [
      { step: 1, reached: 40, answered: 12, stopped: 28, optouts: 3, sample: 'Is this acme plumbing?' },
      { step: 2, reached: 12, answered: 7, stopped: 5, sample: 'Hey acme plumbing I make flyers' },
      { step: 3, reached: 7, answered: 5, stopped: 4, sample: null },
    ],
    nudges: [{ kind: 'followup1', sent: 20, answered: 2, sample: 'Still interested?' }],
  });
  assert.deepEqual(
    out.rows.map((r) => r.label),
    POINTS.map((p) => p.label),
  );
  assert.equal(out.rows[0].optouts, 3);
  assert.equal(out.rows[4].reached, 0);
  // 28 of 40 (70%) dropped at the first text, 5 of 12 at the examples, 4 of 7 at the work question, 2 of 3 at the pay link
  assert.equal(out.worst, 'ask');
  assert.deepEqual(out.pay, { links: 3, paid: 1, waiting: 2 });
  assert.deepEqual(
    out.nudges.map((n) => [n.label, n.sent, n.answered]),
    [
      ['First nudge', 20, 2],
      ['Last nudge', 0, 0],
    ],
  );
});

test('nobody texted yet: empty rows, no worst, a dash for the share', () => {
  const out = shapeSteps({ texted: 0, links: 0, paid: 0, steps: [], nudges: [] });
  assert.equal(out.rows.length, POINTS.length);
  assert.equal(out.worst, '');
  assert.equal(share(0, 0), '–');
  assert.equal(share(7, 12), '58%');
});

test('the bottleneck is the step that loses the biggest share of those who reach it', () => {
  const steps = [
    { step: 1, reached: 28, answered: 15, stopped: 15, sample: '' },
    { step: 2, reached: 13, answered: 5, stopped: 13, sample: '' },
  ];
  assert.equal(shapeSteps({ texted: 28, links: 0, paid: 0, steps, nudges: [] }).worst, 'examples');
  const paying = [
    { step: 1, reached: 10, answered: 9, stopped: 2, sample: '' },
    { step: 2, reached: 8, answered: 8, stopped: 0, sample: '' },
  ];
  assert.equal(shapeSteps({ texted: 10, links: 8, paid: 1, steps: paying, nudges: [] }).worst, 'link');
});
