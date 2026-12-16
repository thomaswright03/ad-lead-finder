// "Not interested" by hand (Thomas, 2026-12-16): someone reading a conversation sees the business is not
// interested and marks it. The lead gets status Not interested and the tag marked-not-interested
// (NOT_INTERESTED_TAG in lib/tags.js), which keeps it out of Needs you; Call now and Interested, never
// bought already skip status Not interested, and Call today skips it because it has no follow-up date.
// Nothing more is sent: no nudges (ai-followups-stopped), and the bot's unsent drafts and queued emails
// are thrown away. If they text again the bot still answers, like after its own polite goodbye.
//
// Unlike the bot's own close (tag ai-closed), this never puts the lead on Drew's "almost bought" call
// list (closer_almost in db/schema.sql needs ai-closed): a person already decided.
//
// Undo puts the lead back as it was: what it was before is kept in bot_settings under
// "not-interested:<lead id>" until then (one small row per marked lead).
import { sql } from './db';
import { addNote, addTag, NOT_INTERESTED_TAG, removeTag, tagsOf } from './tags';
import { logged } from './log.js';

const keyFor = (/** @type {number} */ id) => `not-interested:${id}`;
/** A lead in one of these stays as it is: Do not contact and Sold are never overwritten by this button. */
export const KEEP_STATUSES = ['do_not_call', 'sold'];

/**
 * Marks the lead Not interested. Returns 'marked', 'already' or 'kept' (Do not contact or Sold).
 * @param {number} leadId @param {string} by @param {any} [db]
 */
export async function markNotInterested(leadId, by, db = sql) {
  const [lead] = await db`select status, next_follow_up::text as next_follow_up from leads where id = ${leadId}`;
  if (!lead) return 'kept';
  if (KEEP_STATUSES.includes(lead.status)) return 'kept';
  const tags = await tagsOf(leadId, db);
  if (tags.includes(NOT_INTERESTED_TAG)) return 'already';
  const before = { status: lead.status, next_follow_up: lead.next_follow_up, stopped: tags.includes('ai-followups-stopped') };
  await db`insert into bot_settings (key, value) values (${keyFor(leadId)}, ${JSON.stringify(before)})
           on conflict (key) do update set value = excluded.value`;
  await addTag(leadId, NOT_INTERESTED_TAG, { by, db });
  if (!before.stopped) await addTag(leadId, 'ai-followups-stopped', { by, db });
  await db`update leads set status = 'not_interested', next_follow_up = null, held_by = null, held_until = null, updated_at = now() where id = ${leadId}`;
  await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`;
  await db`update emails set status = 'dismissed' where lead_id = ${leadId} and direction = 'out' and status in ('draft', 'queued')`.catch(
    logged('notInterested: dismiss emails', {}),
  );
  await addNote(leadId, `Marked not interested by ${by}. Nothing more is sent to them. If they text again the bot still answers.`, { by, db });
  return 'marked';
}

/**
 * Takes the mark back: the status and follow-up day it had, and nudges on again if they were on.
 * Returns false when the lead was not marked. `why` goes in the note.
 * @param {number} leadId @param {string} by @param {{ why?: string, db?: any }} [opts]
 */
export async function unmarkNotInterested(leadId, by, { why = '', db = sql } = {}) {
  const tags = await tagsOf(leadId, db);
  if (!tags.includes(NOT_INTERESTED_TAG)) return false;
  const [row] = await db`delete from bot_settings where key = ${keyFor(leadId)} returning value`;
  /** @type {{ status?: string, next_follow_up?: string | null, stopped?: boolean }} */
  let before = {};
  try {
    before = row ? JSON.parse(row.value) : {};
  } catch {
    before = {};
  }
  await removeTag(leadId, NOT_INTERESTED_TAG, { db });
  if (!before.stopped) await removeTag(leadId, 'ai-followups-stopped', { db });
  const status = before.status && before.status !== 'not_interested' ? before.status : 'messaged';
  await db`update leads set status = ${status}, next_follow_up = ${before.next_follow_up ?? null}, updated_at = now()
           where id = ${leadId} and status = 'not_interested'`;
  await addNote(leadId, why || `Not interested taken back by ${by}.`, { by, db });
  return true;
}
