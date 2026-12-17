import { sql } from './db';
import { addNote, addTag, PAUSED_TAG, removeTag, tagsOf } from './tags';

// A person stepped in (Thomas, 2026-12-17): once someone calls, texts or emails a lead by hand, the bot
// leaves that lead alone for good (no replies, nudges or emails: the same lock as "Pause conversation",
// lib/tags.js PAUSED_TAG), and the lead becomes the lead of whoever reached out. Not when the tap is the
// one that hands a lead to the bot (Interested on Call today sends the bot's first text; "Requested an
// email" sends the first email), nor for the bot's own drafts a person approves, nor for Auto Send.
// Lead ownership stays fair: a lead a salesperson or partner already owns stays theirs (their
// commission, lib/ownership.js); a lead nobody owns, or that only the owner's Auto Send started, moves.

/**
 * @param {number} leadId @param {string} by who reached out @param {string} how "called" | "texted" | "emailed"
 * @returns {Promise<{ paused: boolean, hadNeeds: boolean, hold: string | null }>} what it changed, for Undo
 */
export async function personSteppedIn(leadId, by, how) {
  const none = { paused: false, hadNeeds: false, hold: null };
  const name = String(by || '').trim();
  if (!leadId || !name || /^Bot/.test(name)) return none;
  const moved = await sql`
    update leads l set owner = ${name}, owner_since = now(), owner_at = now(), updated_at = now()
    where l.id = ${leadId} and lower(trim(coalesce(l.owner, ''))) <> lower(${name})
      and not exists (select 1 from people p where p.key = lower(trim(l.owner)) and p.active)
    returning l.id`.catch(() => []);
  if (moved.length) await addNote(leadId, `Now ${name}'s lead: they ${how} them.`, { by: 'App' });
  const tags = await tagsOf(leadId);
  if (tags.includes(PAUSED_TAG) || tags.includes('ai-opted-out')) return none;
  const [lead] = await sql`select bot_hold from leads where id = ${leadId}`;
  await addTag(leadId, PAUSED_TAG, { by: name, why: `${name} ${how} them, so the bot leaves them to people` });
  return { paused: true, hadNeeds: tags.includes('ai-needs-human'), hold: lead?.bot_hold ?? null };
}

/** Undo puts the bot's side back as it was before the tap. @param {number} leadId @param {{ paused?: boolean, hadNeeds?: boolean, hold?: string | null } | undefined} was */
export async function undoSteppedIn(leadId, was) {
  if (!was?.paused) return;
  await removeTag(leadId, PAUSED_TAG);
  if (was.hadNeeds) await addTag(leadId, 'ai-needs-human', { by: 'App', why: was.hold || undefined });
  else if (was.hold) await sql`update leads set bot_hold = ${was.hold} where id = ${leadId}`;
}
