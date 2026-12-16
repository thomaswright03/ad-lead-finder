import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromSamples, STUCK_MINUTES } from '../lib/flyerChanging.js';

const read = (/** @type {string} */ p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('only an order bought from sample flyers waits for a flyer change', () => {
  assert.equal(fromSamples({ leadId: '7', samples: [2] }), true);
  assert.equal(fromSamples({ leadId: '7', samples: [] }), false);
  assert.equal(fromSamples({ leadId: '7' }), false);
  assert.equal(fromSamples({ samples: [2] }), false);
  assert.equal(fromSamples({ leadId: 'x; drop', samples: [2] }), false);
  assert.equal(fromSamples(null), false);
});

test('the pay button opens no card page while their flyer is being changed, and says so', () => {
  const act = read('../app/pay/[id]/actions.js');
  assert.ok(act.indexOf('flyerChanging(order)') > 0 && act.indexOf('flyerChanging(order)') < act.indexOf('createCheckout('));
  assert.match(read('../app/pay/[id]/page.js'), /sp\.updating[\s\S]*Nothing was charged/);
  // Both apps give up on a stuck change after the same time.
  assert.match(read('../../web/lib/flyerEdit.js'), new RegExp(`STUCK_MINUTES = ${STUCK_MINUTES};`));
  assert.match(read('../../web/lib/actions.js'), /if \(isBusy\(edit\)\) return \{ error: CHANGING_WORDS/);
});
