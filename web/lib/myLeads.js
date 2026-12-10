// Where each of a person's leads is in the pipeline, and whether the bot is the one texting a lead
// right now. No database here, so it can be tested alone (test/myLeads.test.mjs).
import { STATUSES } from './outcomes.js';
import { NEEDS_PERSON } from './tags.js';

/** The pipeline stops a lead can be at, in order, with the words a person's profile shows. */
export const STAGES = [
  { key: 'call', name: 'Call', line: 'To call or called' },
  { key: 'text', name: 'First text', line: 'Waiting for an answer' },
  { key: 'order', name: 'Order by text', line: 'Talking with the bot' },
  { key: 'pay', name: 'Pay', line: 'Has the pay link' },
  { key: 'flyer', name: 'Flyer made', line: 'Paid, flyer made or being made' },
  { key: 'stopped', name: 'Stopped', line: 'Do not contact or opted out' },
];

/**
 * @param {{ status?: string, tags?: string[], asked_at?: unknown, yes_at?: unknown, paid?: boolean, flyer_done?: boolean }} f
 * @returns {{ key: string, detail: string }}
 */
export function stageOf(f) {
  const tags = f.tags || [];
  if (f.paid) return { key: 'flyer', detail: f.flyer_done ? 'Paid, flyer sent' : 'Paid, flyer being made' };
  if (f.status === 'do_not_call' || tags.includes('ai-opted-out')) return { key: 'stopped', detail: 'Do not contact' };
  if (tags.includes('ai-order-link-sent') || tags.includes('ai-order-placed')) return { key: 'pay', detail: 'Has the pay link, not paid yet' };
  if (f.yes_at) return { key: 'order', detail: 'Said yes to texts, ordering by text' };
  if (f.asked_at) return { key: 'text', detail: 'Got the first text, no answer yet' };
  return { key: 'call', detail: STATUSES[/** @type {keyof typeof STATUSES} */ (f.status || 'new')] || 'New' };
}

/**
 * True when the bot is the one texting this lead right now: the bot is on, the lead said yes to texts
 * (or was marked so), nothing flagged it for a person, and it has not opted out. A person who wants to
 * send a text into such a conversation has to "Step in" with the PIN, every time.
 * @param {{ mode: string, lead: { text_ok?: boolean, bot_hold?: string | null, status?: string } | null | undefined, tags?: string[], blocked?: boolean }} a
 */
export function botHandles({ mode, lead, tags = [], blocked = false }) {
  if (!lead || mode === 'off' || blocked || lead.status === 'do_not_call') return false;
  if (!lead.text_ok || lead.bot_hold) return false;
  return !tags.some((t) => NEEDS_PERSON.includes(t));
}
