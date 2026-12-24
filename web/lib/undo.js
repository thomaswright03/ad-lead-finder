// Undo for "what happened" on a lead. After someone taps an outcome, a bar shows for ten seconds
// with an Undo button (components/UndoBar.js). Undo puts the lead back exactly as it was: status,
// tries, follow-up date, whose lead it is, the no-call list, and the history line.
//
// The things that cannot be taken back are a text and an email. So "Interested" does not send the
// first text, and "Requested an email" does not send the first email, at the moment of the tap:
// each is held for those ten seconds and goes out when they are over (settleUndo), or never if Undo
// was pressed. If the browser is closed in between, it still goes out with the person's next tap
// (and a held first text also with the bot's next run, as the lead keeps its tag).
//
// One record per signed-in person, their latest tap, kept in bot_settings under "undo:<name>".
import { deliver } from './bot';
import { confirmAsk } from './consent';
import { sql } from './db';
import { nameKey } from './payoutRules';
import { worked } from './people';
import { addNote, addTag, removeTag } from './tags';
import { cancelReminder } from './callBackText';
import { undoSteppedIn } from './stepIn';
import { emailTemplates } from './emailScripts';
import { filledEmails } from './emailWords.js';
import { emailLead } from './emails';
import { codeOf } from './people';
import { CODE } from './templates.js';
import { logged } from './log.js';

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
 * Text 1 (the "Reply YES" confirmation request, confirmAsk) to a lead marked yes. A failure is left as a note; the tag stays.
 * Returns { ok, error } so the undo bar can tell the caller whether it went out.
 */
async function sendHello(leadId, by) {
  const [lead] = await sql`select business, status from leads where id = ${leadId}`;
  if (!lead) return { ok: false, error: 'the lead is gone' };
  const res = await deliver(leadId, confirmAsk(), { by, hello: true });
  if (res.ok) {
    await sql`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and kind in ('hello', 'consent') and status in ('draft', 'queued')`;
    await worked(leadId, by, 'text');
    return { ok: true, error: '' };
  }
  if (/already/i.test(res.error || '')) return { ok: true, error: '' };
  await addNote(leadId, `The first text did not go out: ${res.error}`);
  return { ok: false, error: res.error || 'unknown error' };
}

/**
 * The first email after "Requested an email", in the owner's wording (Settings > Email scripts)
 * with the caller's name and promo code. A failure is left as a note; the address stays saved.
 * @param {number} leadId @param {string} by
 */
async function sendFirstEmail(leadId, by) {
  const [lead] = await sql`select * from leads where id = ${leadId}`;
  if (!lead) return { ok: false, error: 'the lead is gone' };
  const code = (await codeOf(by).catch(logged('undo: codeOf()', null))) || CODE;
  const [first] = filledEmails(lead, code, by, await emailTemplates());
  const res = await emailLead({ leadId, subject: first.subject, body: first.text, by });
  if (res.ok) {
    await worked(leadId, by, 'email');
    await addNote(leadId, `First email sent to ${lead.email}.`, { by });
    return { ok: true, error: '' };
  }
  await addNote(leadId, `The first email did not go out: ${res.error}`);
  return { ok: false, error: res.error || 'unknown error' };
}

/** What was held back for the tap goes out now. @param {any} rec @param {string} name */
async function release(rec, name) {
  if (rec?.hello) return { ...rec, sent: await sendHello(rec.leadId, rec.by || name) };
  if (rec?.mail) return { ...rec, sent: await sendFirstEmail(rec.leadId, rec.by || name) };
  return rec;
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
 * held back for the undo happens now: the first text after "Interested", or the first email after
 * "Requested an email".
 */
export async function settleUndo(name) {
  return release(await claim(name), name);
}

/**
 * The backstop for a held email: run on the server a little after the undo time is over, in case
 * the caller's browser was closed before its bar ran out. Settles the tap only if it is still the
 * same one waiting (a bar, a next tap or Undo may already have taken it), so nothing goes twice.
 * @param {string} name @param {number | string} activityId
 */
export async function settleIfWaiting(name, activityId) {
  const [row] = await sql`delete from bot_settings where key = ${keyFor(name)} and (value::jsonb ->> 'activityId') = ${String(activityId)} returning value`;
  return row ? release(read(row.value), name) : null;
}
/** How long after the tap the backstop runs: the undo time, its grace, and two seconds more. */
export const BACKSTOP_MS = (UNDO_SECONDS + GRACE_SECONDS + 2) * 1000;

/**
 * Undo was pressed. Puts the lead back as it was and removes what the tap added. Returns
 * { undone: true, business } or { undone: false } when it was too late (the tap then stands).
 */
export async function undoLast(name) {
  const rec = await claim(name);
  if (!rec) return { undone: false };
  if (age(rec) > UNDO_SECONDS + GRACE_SECONDS) {
    await release(rec, name);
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
  // The bot's lock and the call back that tap put on (lib/stepIn.js, Priority Leads' Interested).
  await undoSteppedIn(rec.leadId, rec.stepped);
  if (rec.key === 'interested') {
    await cancelReminder(rec.leadId);
    await sql`update leads set call_back_at = null, call_back_by = null where id = ${rec.leadId} and call_back_at is not null`;
  }
  // "Requested an email": the address they gave and the tag go too, and the held email never goes.
  if (rec.mail) {
    await sql`update leads set email = ${rec.emailBefore ?? null}, updated_at = now() where id = ${rec.leadId}`;
    if (rec.taggedEmail) await removeTag(rec.leadId, 'email-requested');
    await sql`delete from activities where lead_id = ${rec.leadId} and outcome = 'note' and notes like 'Asked on the call to be emailed at %' and created_at >= ${rec.since}`;
  }
  return { undone: true, business: rec.business || '', label: rec.label || '' };
}
