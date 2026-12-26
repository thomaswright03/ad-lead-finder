import { sql, today } from './db';
import { ensureSchema } from './schema';
import { logged } from './log.js';

// Tags on a lead, used the way the Kaizen bot uses GoHighLevel tags: the bot reads them to decide
// what it may do, writes them to record what it did, and you add or remove them to steer it.
// Removing a tag is how you undo what it stands for (remove ai-needs-human and the bot answers
// that lead again). You can also add any tag of your own; the bot ignores tags it doesn't know.

export const TAGS = {
  'ai-outreach-eligible': {
    label: 'OK to text',
    tone: 'good',
    what: 'They said yes on a call to being texted. The bot may text them first and answers their replies. Without this tag the bot leaves the lead alone.',
  },
  'ai-outreach-sent': { label: 'First text sent', tone: '', what: 'The bot’s first text went out.' },
  'ai-followup-1-sent': { label: 'First nudge sent', tone: '', what: 'First nudge sent, 23 hours with no reply. Removed when they text, so the drip starts over.' },
  'ai-followup-2-sent': { label: 'Last nudge sent', tone: '', what: 'Second nudge sent, 3 days after the first. No more nudges unless they text, which starts the drip over.' },
  'ai-followups-stopped': { label: 'No more nudges', tone: '', what: 'No more nudges (they said no, or asked not to be followed up). The bot still answers if they text.' },
  'ai-not-their-ad': {
    label: 'Not their ad',
    tone: '',
    what: 'They said the ad is not theirs. Only an explicit yes or a buying question opens the pitch; "who is this" or "ok" does not.',
  },
  'ai-needs-human': { label: 'A person has this', tone: 'warn', what: 'A person has this conversation. The bot writes nothing for this lead until you remove the tag.' },
  'ai-follow-up-promised': { label: 'Follow-up promised', tone: 'warn', what: 'The bot told them a person would do something. Do it, then remove the tag.' },
  'ai-liability-flag': { label: 'Read this text', tone: 'warn', what: 'The bot sent a text you should read (see the note). Remove the tag once you have.' },
  'ai-dnd-review-needed': {
    label: 'Check the text block',
    tone: 'warn',
    what: 'Texts to this number are blocked but nothing shows they asked to stop. Check whether the block is a mistake.',
  },
  'ai-closed': {
    label: 'Closed: not interested',
    tone: '',
    what: 'They said no and the bot said a polite goodbye. Nothing more is sent; if they text a question or show interest, the bot picks it back up.',
  },
  'ai-opted-out': { label: 'Asked to stop', tone: 'bad', what: 'They asked to stop. Nothing texts them. Only a person removes this, and only if they ask to hear from you again.' },
  'ai-order-link-sent': {
    label: 'Pay link sent',
    tone: '',
    what: 'Their order was taken, by the bot by text or by a caller on the phone, and they have the pay link. Not paid yet (see the note for what they ordered).',
  },
  'ai-order-placed': { label: 'Paid order', tone: 'good', what: 'A paid order from this phone number, by text or on the website. Nudges stop.' },
  'hand-test-noon': {
    label: 'Hand test: noon',
    tone: 'warn',
    what: 'Set aside for the owner to text by hand from his own phone (noon group). Out of Call today and the bot. Remove the tag to put it back.',
  },
  'hand-test-230pm': {
    label: 'Hand test: 2:30 PM',
    tone: 'warn',
    what: 'Set aside for the owner to text by hand from his own phone (2:30 PM group). Out of Call today and the bot. Remove the tag to put it back.',
  },
  'hand-test-5pm': {
    label: 'Hand test: 5 PM',
    tone: 'warn',
    what: 'Set aside for the owner to text by hand from his own phone (5 PM group). Out of Call today and the bot. Remove the tag to put it back.',
  },
  'ai-paused': {
    label: 'Paused to call',
    tone: 'warn',
    what: 'Someone pressed "Pause conversation" to call them. The bot sends nothing to this lead (no replies, no nudges, no emails) until someone presses "Resume bot". Kept out of Needs you.',
  },
  'ai-buying-sign': {
    label: 'Ready to buy',
    tone: 'good',
    what: 'They asked the price or how it works, picked a flyer, asked to see theirs, or gave an email. They sit at the top of Call now: pause the conversation and call them. Remove the tag once you have.',
  },
  'marked-not-interested': {
    label: 'Marked not interested',
    tone: 'bad',
    what: 'Someone pressed "Not interested" on this conversation. It left Call now, Needs you and Call today, and nothing more is sent (no nudges, no emails). If they text again the bot still answers, and a buying sign puts them back. Undo on the conversation takes it back.',
  },
  'contract-app': { label: 'In the contract app', tone: 'good', what: 'Sent to the contract app: they bought a flyer, or someone marked them as interested in more than flyers.' },
  'contract-signed': { label: 'Contract signed', tone: 'good', what: 'They signed the lead generation contract (the contract app told us).' },
  'contract-bounced': { label: 'Contract email bounced', tone: 'warn', what: 'The contract email did not arrive. Get the right address and correct it in the contract app.' },
  'taken-care-of': {
    label: 'Taken care of',
    tone: '',
    what: 'A person handled this lead and took it out of Needs you (see the note for how). The bot still stays out of it. If they text again it comes back to Needs you.',
  },
};

/** Tags that mean a person has something to do. These fill the inbox's "Needs you" tab. */
export const NEEDS_PERSON = ['ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag', 'ai-dnd-review-needed'];
/**
 * "Taken care of" (Thomas, 2026-12-12): the owner or a partner handled a Needs you lead, wrote how,
 * and took it out of Needs you. It only ever sits beside ai-needs-human (the other Needs you tags are
 * taken off instead), so the bot stays out of the lead. A new text from them, a new Needs you tag or
 * "Give back to bot" takes it off again.
 */
export const CARED_TAG = 'taken-care-of';
/**
 * "Pause conversation" (Thomas, 2026-12-16): the bot finds who is interested, a person calls to close.
 * The button stops the bot for that lead at once, even mid-conversation: it always sits beside
 * ai-needs-human (which every bot path already obeys: the Python runs, the app's sends, the inbound
 * replies), and also stops queued emails. It keeps the lead out of Needs you, since the person who
 * paused it is already calling. "Resume bot" takes both tags off and the bot answers anything waiting.
 */
export const PAUSED_TAG = 'ai-paused';
/**
 * "Not interested" (Thomas, 2026-12-16): someone reading a conversation saw they are not interested and
 * marked it by hand (lib/notInterested.js). Status Not interested, no more nudges or emails, and out of
 * Call now, Needs you and Call today. Undo takes it back.
 */
export const NOT_INTERESTED_TAG = 'marked-not-interested';
/** Tags that take a lead with ai-needs-human out of Needs you. */
const OUT_OF_NEEDS = [CARED_TAG, PAUSED_TAG, NOT_INTERESTED_TAG];
/** True when these tags put the lead in Needs you. */
export const inNeedsYou = (/** @type {string[]} */ tags) => tags.some((t) => NEEDS_PERSON.includes(t)) && !tags.some((t) => OUT_OF_NEEDS.includes(t));
/** SQL: the lead in this column (default g.lead_id) is not marked Taken care of, Paused to call or Not interested. Goes beside a `g.tag in NEEDS_PERSON` check. */
export const notCaredFor = (column = 'g.lead_id') => sql`not exists (select 1 from lead_tags c where c.lead_id = ${sql(column)} and c.tag in ${sql(OUT_OF_NEEDS)})`;
/** With any of these the bot sends no more nudges, by text or by email (DRIP_DONE in leadfinder/botsql.py). */
export const DRIP_DONE = ['ai-opted-out', 'ai-needs-human', 'ai-followups-stopped', 'ai-order-placed', 'ai-closed'];
/** Tags of the current drip round. A text from them takes these off, so they can get 2 new nudges. */
export const TEXT_DRIP_ROUND = ['ai-followup-1-sent', 'ai-followup-2-sent'];

/** The words a person sees for a tag: "OK to text" for ai-outreach-eligible. Your own tags as typed. */
export const tagLabel = (tag) => TAGS[tag]?.label || tag;

/** A tag typed as its label ("OK to text") is that tag. */
export const tagFromLabel = (typed) => {
  const t = String(typed || '')
    .trim()
    .toLowerCase();
  return Object.keys(TAGS).find((k) => TAGS[k].label.toLowerCase() === t) || typed;
};

export const cleanTag = (tag) =>
  String(tag || '')
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);

const DIGITS = sql`regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')`;

// The tables (and the one-time tags for leads from before tags existed) are in db/schema.sql.
export const tagTables = () => ensureSchema();

export async function tagsOf(leadId, db = sql) {
  await tagTables();
  return (await db`select tag from lead_tags where lead_id = ${leadId} order by created_at, tag`).map((r) => r.tag);
}

/**
 * Puts a tag on a lead. The few tags that stand for a setting switch that setting too, so the
 * tag and the setting can never disagree. Returns true when the tag was not there before.
 */
export async function addTag(leadId, rawTag, { by = 'Bot', why = /** @type {string | null} */ (null), db = sql } = {}) {
  const tag = cleanTag(rawTag);
  if (!leadId || !tag) return false;
  await tagTables();
  const added = await db`insert into lead_tags (lead_id, tag, added_by) values (${leadId}, ${tag}, ${by})
                         on conflict do nothing returning tag`;
  if (tag === 'ai-outreach-eligible') await db`update leads set text_ok = true, updated_at = now() where id = ${leadId}`;
  // Something new needs a person: the lead goes back into Needs you.
  if (NEEDS_PERSON.includes(tag) && added.length) await db`delete from lead_tags where lead_id = ${leadId} and tag = ${CARED_TAG}`;
  if (tag === 'ai-needs-human') {
    await db`update leads set bot_hold = coalesce(bot_hold, ${why || 'a person has this conversation'}),
               next_follow_up = ${today()}, updated_at = now() where id = ${leadId}`;
    await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`.catch(logged('tags: database update', {}));
  }
  if (tag === PAUSED_TAG) {
    // Paused: the bot's own lock goes on with it, and nothing already written goes out, texts or emails.
    await db`insert into lead_tags (lead_id, tag, added_by) values (${leadId}, 'ai-needs-human', ${by}) on conflict do nothing`;
    await db`update leads set bot_hold = coalesce(bot_hold, ${why || 'paused so a person can call them'}), updated_at = now() where id = ${leadId}`;
    await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`;
    await db`update emails set status = 'dismissed' where lead_id = ${leadId} and direction = 'out' and status in ('draft', 'queued')`.catch(logged('tags: database update', {}));
  }
  if (tag === 'ai-opted-out') {
    await db`insert into text_optouts (phone) select right(${DIGITS}, 10) from leads l
             where l.id = ${leadId} and length(${DIGITS}) >= 10 on conflict do nothing`;
    await db`update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = ${leadId}`;
    await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`.catch(logged('tags: database update', {}));
  }
  if (tag === 'ai-closed') {
    await db`update leads set status = 'not_interested', next_follow_up = null, updated_at = now() where id = ${leadId} and status not in ('do_not_call', 'sold')`;
  }
  // No tag stars a conversation: the star is for people only, never the bot (Thomas, 2026-12-17).
  return added.length > 0;
}

/** Takes a tag off a lead, and undoes the setting it stands for. */
export async function removeTag(leadId, rawTag, { db = sql } = {}) {
  const tag = cleanTag(rawTag);
  if (!leadId || !tag) return false;
  await tagTables();
  const gone = await db`delete from lead_tags where lead_id = ${leadId} and tag = ${tag} returning tag`;
  if (tag === 'ai-outreach-eligible') await db`update leads set text_ok = false, updated_at = now() where id = ${leadId}`;
  // Resume bot (taking ai-paused off) gives the lead back to the bot too, and so does "Give back to
  // bot" on a paused lead: the two tags always come off together.
  if (tag === 'ai-needs-human' || tag === PAUSED_TAG) {
    await db`update leads set bot_hold = null, updated_at = now() where id = ${leadId}`;
    await db`delete from lead_tags where lead_id = ${leadId} and tag in (${CARED_TAG}, ${PAUSED_TAG}, 'ai-needs-human')`;
  }
  if (tag === 'ai-closed') await db`update leads set status = 'messaged', updated_at = now() where id = ${leadId} and status = 'not_interested'`;
  if (tag === 'ai-opted-out') {
    await db`delete from text_optouts where phone = (select right(${DIGITS}, 10) from leads l where l.id = ${leadId})`;
    await db`update leads set status = 'messaged', updated_at = now() where id = ${leadId} and status = 'do_not_call'`;
  }
  return gone.length > 0;
}

/** A note on the lead, shown under Notes. The bot leaves one whenever it tags, stops or flags. */
export async function addNote(leadId, body, { by = 'Bot', db = sql } = {}) {
  const text = String(body || '')
    .trim()
    .slice(0, 2000);
  if (!leadId || !text) return;
  await tagTables();
  await db`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'note', ${text}, ${by})`;
}

/** Records the first time a lead was texted, replied or ordered. Counted once each, when it happens. */
export async function funnel(leadId, event, db = sql) {
  if (!leadId) return;
  await tagTables();
  await db`insert into funnel_events (lead_id, event) values (${leadId}, ${event}) on conflict do nothing`;
}
