// Undo for "what happened" on a lead. After someone taps an outcome, a bar shows for ten seconds
// with an Undo button (components/UndoBar.js). Undo puts the lead back exactly as it was: status,
// tries, follow-up date, whose lead it is, the no-call list, and the history line.
//
// The one thing that cannot be taken back is a text. So "Interested" does not send the first text
// at the moment of the tap: it is held for those ten seconds and goes out when they are over
// (settleUndo), or never if Undo was pressed. If the browser is closed in between, it still goes
// out: with the person's next tap or page, or with the bot's next run (the lead keeps its tag).
//
// One record per signed-in person, their latest tap, kept in bot_settings under "undo:<name>".
import { deliver } from './bot';
import { hello } from './consent';
import { sql } from './db';
import { nameKey } from './payoutRules';
import { worked } from './people';
import { addNote, addTag, removeTag } from './tags';

export const UNDO_SECONDS = 10;
/** Undo is still accepted this long after the bar ran out, for a tap that was already on its way. */
const GRACE_SECONDS = 3;
const SAID_YES = 'Marked: they said yes on a call to being texted.';

const keyFor = (name) => `undo:${nameKey(name)}`;

/**
 * They said yes on the call to being texted: who marked it and when is kept with the tag and in a
 * note. Returns true when this call added the tag (so an undo knows to take it off again).
 */
export async function markYes(leadId, by) {
  const [lead] = await sql`select phone from leads where id = ${leadId}`;
  if (!lead) return false;
  const added = await addTag(leadId, 'ai-outreach-eligible', { by });
  if (added) await addNote(leadId, SAID_YES, { by });
  return Boolean(added);
}

/**
 * Text 1 ("Hey is this ...?") to a lead marked yes. A failure is left as a note; the tag stays.
 * Returns { ok, error } so the undo bar can tell the caller whether it went out.
 */
async function sendHello(leadId, by) {
  const [lead] = await sql`select business, status from leads where id = ${leadId}`;
  if (!lead) return { ok: false, error: 'the lead is gone' };
  const res = await deliver(leadId, hello(lead.business), { by, hello: true });
  if (res.ok) {
    await sql`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and kind in ('hello', 'consent') and status in ('draft', 'queued')`;
    await worked(leadId, by, 'text');
    return { ok: true, error: '' };
  }
  if (/already/i.test(res.error || '')) return { ok: true, error: '' };
  await addNote(leadId, `The first text did not go out: ${res.error}`);
  return { ok: false, error: res.error || 'unknown error' };
}

/** Remembers the tap just saved, replacing the person's earlier one. */
export async function rememberUndo(name, rec) {
  if (!nameKey(name) || !rec?.activityId) return;
  await sql`insert into bot_settings (key, value) values (${keyFor(name)}, ${JSON.stringify({ ...rec, by: name })})
            on conflict (key) do update set value = excluded.value`;
}

const read = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const age = (rec) => (Date.now() - new Date(rec.at).getTime()) / 1000;

/** The person's latest tap while it can still be undone, with the milliseconds left; else null. */
export async function pendingUndo(name) {
  if (!nameKey(name)) return null;
  const [row] = await sql`select value from bot_settings where key = ${keyFor(name)}`;
  const rec = row && read(row.value);
  if (!rec) return null;
  return { ...rec, msLeft: Math.max(0, Math.round((UNDO_SECONDS - age(rec)) * 1000)) };
}

/** Takes the record out, so only one of "time is up" and "Undo" can act on it. */
async function claim(name) {
  const [row] = await sql`delete from bot_settings where key = ${keyFor(name)} returning value`;
  return row ? read(row.value) : null;
}

/**
 * The ten seconds are over (or the person moved on to the next lead): the tap stands. What was
 * held back for the undo happens now: the first text after "Interested".
 */
export async function settleUndo(name) {
  const rec = await claim(name);
  if (rec?.hello) return { ...rec, sent: await sendHello(rec.leadId, rec.by || name) };
  return rec;
}

/**
 * Undo was pressed. Puts the lead back as it was and removes what the tap added. Returns
 * { undone: true, business } or { undone: false } when it was too late (the tap then stands).
 */
export async function undoLast(name) {
  const rec = await claim(name);
  if (!rec) return { undone: false };
  if (age(rec) > UNDO_SECONDS + GRACE_SECONDS) {
    if (rec.hello) await sendHello(rec.leadId, rec.by || name);
    return { undone: false };
  }
  const b = rec.before || {};
  await sql.begin(async (tx) => {
    await tx`delete from activities where id = ${rec.activityId} and lead_id = ${rec.leadId}`;
    // What the tap wrote under the person's name, so an undone tap earns nothing.
    await tx`delete from lead_touches where lead_id = ${rec.leadId} and lower(person) = ${nameKey(rec.by || name)} and at >= ${rec.since}`;
    if (rec.taggedYes) await tx`delete from activities where lead_id = ${rec.leadId} and outcome = 'note' and notes = ${SAID_YES} and created_at >= ${rec.since}`;
    // Leaving "Do not contact" this way also takes the number off the no-call list (no_contact_sync).
    await tx`update leads set status = ${b.status}, attempts = ${b.attempts}, next_follow_up = ${b.next_follow_up},
               last_contacted_at = ${b.last_contacted_at}, owner = ${b.owner}, owner_since = ${b.owner_since}, owner_at = ${b.owner_at},
               updated_at = now()
             where id = ${rec.leadId}`;
  });
  if (rec.taggedYes) await removeTag(rec.leadId, 'ai-outreach-eligible');
  return { undone: true, business: rec.business || '', label: rec.label || '' };
}
