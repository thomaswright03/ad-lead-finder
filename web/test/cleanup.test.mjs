// Inbox cleanup (Thomas, 2026-12-11): lib/cleanupRules.js decides what each conversation from the
// first "I know them" batch needs. A real answer or a stop request is never cleared.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanupAdvice } from '../lib/cleanupRules.js';

const out = (o = {}) => ({ direction: 'out', body: 'Is this Ace?', status: 'delivered', ...o });
const inn = (body, seen = false) => ({ direction: 'in', body, seen });
const WELCOME = '[Gecko Service Pros Inc.]: You are now opted-in to receive messages. To opt-out, reply STOP. Msg & data rates may apply.';

test('a real answer is kept, even when the intro videos failed', () => {
  const a = cleanupAdvice({ tags: ['ai-needs-human'], texts: [out(), inn('Yes it is'), out({ status: 'failed', error_code: '12300' })] });
  assert.equal(a.kind, 'real');
  assert.equal(a.dismiss, false);
  assert.equal(a.read, false);
  assert.match(a.why, /12300/);
});

test("only the business's own auto-welcome came back: junk", () => {
  const a = cleanupAdvice({ tags: ['ai-needs-human'], texts: [out(), inn(WELCOME)] });
  assert.equal(a.kind, 'junk');
  assert.equal(a.dismiss, true);
  assert.equal(a.read, true);
});

test('a text that never arrived: junk, nothing to answer', () => {
  for (const c of [{ texts: [out({ status: 'undelivered', error_code: '30006' })] }, { cantText: '30005', texts: [out()] }, { texts: [out({ status: 'failed' })] }]) {
    const a = cleanupAdvice({ tags: ['ai-needs-human'], ...c });
    assert.equal(a.kind, 'junk');
    assert.equal(a.dismiss, true);
  }
});

test('a stop request is never cleared or undone', () => {
  const a = cleanupAdvice({ tags: ['ai-opted-out', 'ai-needs-human'], optedOut: true, texts: [out(), inn('STOP')] });
  assert.equal(a.kind, 'stopped');
  assert.equal(a.dismiss, false);
  assert.equal(a.read, true);
});

test('no Needs you flag: nothing to take off', () => {
  const a = cleanupAdvice({ tags: [], texts: [out({ status: 'undelivered', error_code: '30003' })] });
  assert.equal(a.dismiss, false);
  assert.equal(a.needs, false);
});

test('no answer yet with a stray Needs you flag: the flag comes off', () => {
  const a = cleanupAdvice({ tags: ['ai-follow-up-promised'], texts: [out()] });
  assert.equal(a.kind, 'waiting');
  assert.equal(a.dismiss, true);
});

test('a failed intro video (12300) is not a dead number: never pre-ticked as junk', () => {
  const replied = cleanupAdvice({ tags: ['ai-needs-human'], texts: [out({ status: 'undelivered', error_code: '12300' }), inn('Yes this is SAC')] });
  assert.equal(replied.kind, 'real');
  assert.equal(replied.dismiss, false);
  const quiet = cleanupAdvice({ tags: [], texts: [out({ status: 'undelivered', error_code: '12300' })] });
  assert.notEqual(quiet.kind, 'junk');
});
