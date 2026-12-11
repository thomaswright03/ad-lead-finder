import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shapeSteps, share } from '../lib/textStepsRules.js';

test('rows for each text, the worst one, the pay link and both nudges', () => {
  const out = shapeSteps({
    texted: 40,
    links: 3,
    paid: 1,
    steps: [
      { step: 1, reached: 40, answered: 12, stopped: 28, sample: 'Is this acme plumbing?' },
      { step: 2, reached: 12, answered: 7, stopped: 5, sample: 'Hey acme plumbing I make flyers' },
      { step: 3, reached: 7, answered: 5, stopped: 4, sample: null },
    ],
    nudges: [{ kind: 'followup1', sent: 20, answered: 2, sample: 'Still interested?' }],
  });
  assert.deepEqual(
    out.rows.map((r) => r.label),
    ['Text 1', 'Text 2', 'Text 3'],
  );
  assert.equal(out.worst, 't1');
  assert.deepEqual(out.pay, { links: 3, paid: 1, waiting: 2 });
  assert.deepEqual(
    out.nudges.map((n) => [n.label, n.sent, n.answered]),
    [
      ['First nudge', 20, 2],
      ['Last nudge', 0, 0],
    ],
  );
});

test('nobody texted yet: one empty row, no worst, a dash for the share', () => {
  const out = shapeSteps({ texted: 0, links: 0, paid: 0, steps: [], nudges: [] });
  assert.equal(out.rows.length, 1);
  assert.equal(out.worst, '');
  assert.equal(share(0, 0), '–');
  assert.equal(share(7, 12), '58%');
});
