// Where a person's lead is in the pipeline, and when a text into a conversation needs "Step in?" and the PIN.
import test from 'node:test';
import assert from 'node:assert/strict';
import { botHandles, STAGES, stageOf } from '../lib/myLeads.js';

test('each lead is at one stop, the furthest it has reached', () => {
  assert.deepEqual(
    STAGES.map((s) => s.key),
    ['call', 'text', 'order', 'pay', 'flyer', 'stopped'],
  );
  assert.equal(stageOf({ status: 'new' }).key, 'call');
  assert.equal(stageOf({ status: 'callback' }).detail, 'Call back');
  assert.equal(stageOf({ status: 'interested', asked_at: new Date() }).key, 'text');
  assert.equal(stageOf({ asked_at: new Date(), yes_at: new Date() }).key, 'order');
  assert.equal(stageOf({ yes_at: new Date(), tags: ['ai-order-link-sent'] }).key, 'pay');
  assert.equal(stageOf({ tags: ['ai-order-link-sent'], paid: true }).key, 'flyer');
  assert.equal(stageOf({ paid: true, flyer_done: true }).detail, 'Paid, flyer sent');
  assert.equal(stageOf({ status: 'do_not_call', asked_at: new Date() }).key, 'stopped');
  assert.equal(stageOf({ tags: ['ai-opted-out'] }).key, 'stopped');
});

test('the bot is handling a conversation only when nothing flagged it for a person', () => {
  const lead = { text_ok: true, bot_hold: null, status: 'interested' };
  assert.equal(botHandles({ mode: 'on', lead }), true);
  assert.equal(botHandles({ mode: 'drafts', lead }), true);
  assert.equal(botHandles({ mode: 'off', lead }), false);
  assert.equal(botHandles({ mode: 'on', lead, tags: ['ai-needs-human'] }), false);
  assert.equal(botHandles({ mode: 'on', lead, tags: ['ai-liability-flag'] }), false);
  assert.equal(botHandles({ mode: 'on', lead: { ...lead, bot_hold: 'asked for a refund' } }), false);
  assert.equal(botHandles({ mode: 'on', lead: { ...lead, text_ok: false } }), false);
  assert.equal(botHandles({ mode: 'on', lead, blocked: true }), false);
  assert.equal(botHandles({ mode: 'on', lead: null }), false);
});
