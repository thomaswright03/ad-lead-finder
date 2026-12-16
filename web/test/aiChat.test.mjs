import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanMessage, freeSlot, isWorking, MAX_MESSAGE, STUCK_MINUTES, tenDigits, titleOf } from '../lib/aiChatRules.js';
import { OWNER_ONLY_TABS, tabsFor } from '../lib/steps.js';

const read = (/** @type {string} */ p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('a message is tidied and capped, and a chat is titled from it', () => {
  assert.equal(cleanMessage('  make   a flyer \n\n\n\n for D1  '), 'make a flyer \n\n for D1');
  assert.equal(cleanMessage(null), '');
  assert.equal(cleanMessage('x'.repeat(9000)).length, MAX_MESSAGE);
  assert.equal(titleOf('Make an animated flyer for D1 Window Tint in Mesa with a rolling punch word'), 'Make an animated flyer for D1 Window Tint in Mesa with a...');
  assert.equal(titleOf('   '), 'New chat');
});

test('a lead is found by the last ten digits, and a flyer takes the first free sample number', () => {
  assert.equal(tenDigits('+1 (480) 555-0123'), '4805550123');
  assert.equal(tenDigits('555-0123'), '');
  assert.equal(freeSlot([]), 1);
  assert.equal(freeSlot([1, 3]), 2);
  assert.equal(freeSlot([1, 2, 3]), 0);
});

test('a reply is being written only while that is believable', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  const at = (/** @type {number} */ m) => new Date(now.getTime() - m * 60_000);
  assert.equal(isWorking({ status: 'queued', created_at: at(1) }, now), true);
  assert.equal(isWorking({ status: 'working', created_at: at(STUCK_MINUTES + 1) }, now), false);
  assert.equal(isWorking({ status: 'done', created_at: at(1) }, now), false);
});

test('the flyer chat is the owner’s tab and its limits match the run', () => {
  assert.ok(OWNER_ONLY_TABS.includes('ai'));
  assert.ok(tabsFor('flyer', 'owner').some(([k]) => k === 'ai'));
  assert.ok(!tabsFor('flyer', 'partner').some(([k]) => k === 'ai'));
  assert.match(read('../app/ai/page.js'), /requireOwner/);
  assert.match(read('../app/api/ai/route.js'), /role !== 'owner'/);
  assert.match(read('../app/api/ai/file/[token]/route.js'), /role !== 'owner'/);
  assert.match(read('../lib/aiChatActions.js'), /requireOwner/);
});
