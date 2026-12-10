import assert from 'node:assert/strict';
import test from 'node:test';
import { callScript, fill, PROBLEM_SENTENCES, TEMPLATES } from '../lib/templates.js';

// Every weak point the lead finder can store (leadfinder/enrich.py, lazy_score), in its order.
const REASONS = ['short post text', 'mostly ALL CAPS', 'no offer', 'phone only in the image', 'no button'];
const INTERNAL = /short post text|ALL CAPS|no offer\b|phone only in the image|no button\b/;

function combos(list) {
  return list.reduce((all, r) => all.concat(all.map((c) => [...c, r])), [[]]);
}

test('every script reads as natural sentences for every stored weak-point combination', () => {
  assert.equal(combos(REASONS).length, 32);
  for (const reasons of [...combos(REASONS).map((c) => c.join(', ')), 'something new, unknown', null]) {
    for (const t of TEMPLATES) {
      const out = fill(t.text, { business: 'Valley Tree Service', lazy_reasons: reasons, flyer_tags: 'A1: busy layout, no offer' });
      assert.doesNotMatch(out, INTERNAL, `${t.id} with "${reasons}": ${out}`);
      assert.doesNotMatch(out, /[{}]/, out);
      for (const sentence of out.split(/(?<=[.!?])\s+/)) assert.match(sentence, /^[A-Z0-9"']/, `${t.id}: "${sentence}" in ${out}`);
    }
  }
});

test('the straight pitch names one real weak point as a sentence', () => {
  const out = fill(TEMPLATES[0].text, { business: 'Valley Tree Service', lazy_reasons: 'short post text, mostly ALL CAPS, no offer' });
  assert.ok(out.includes(PROBLEM_SENTENCES['no offer']), out);
  const none = fill(TEMPLATES[0].text, { business: 'Valley Tree Service', lazy_reasons: '' });
  assert.match(none, /on Meta\. I made these/);
});

test("call script: Thomas's words, with the business and the caller filled in", () => {
  const lines = callScript({ business: 'Dunkwell Pool Care' }, 'Thomas');
  const you = lines.filter((l) => l.who === 'you').map((l) => l.line);
  assert.deepEqual(you, [
    'Hey is this Dunkwell Pool Care?',
    'Great this is Thomas, Can I ask you a question?',
    'I make social media flyers, and was wondering if I could send you some of my drafts for your social media?',
    'Is this number good to text?',
    'Great let me know what you think.',
  ]);
  assert.equal(lines.filter((l) => l.who === 'them').length, 4);
  const blank = callScript({}, '');
  assert.equal(blank[0].line, 'Hey is this the owner?');
  assert.equal(blank[2].line, 'Great this is me, Can I ask you a question?');
});
