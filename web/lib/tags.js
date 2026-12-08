import { noContactSetup } from './noContact';
import { sql, today } from './db';
import { textTables } from './texts';

// Tags on a lead, used the way the Kaizen bot uses GoHighLevel tags: the bot reads them to decide
// what it may do, writes them to record what it did, and you add or remove them to steer it.
// Removing a tag is how you undo what it stands for (remove ai-needs-human and the bot answers
// that lead again). You can also add any tag of your own; the bot ignores tags it doesn't know.

export const TAGS = {
  'ai-outreach-eligible':  { tone: 'good', what: 'They said yes on a call to being texted. The bot may text them first and answers their replies. Without this tag the bot leaves the lead alone.' },
  'ai-outreach-sent':      { tone: '',     what: 'The bot’s first text went out.' },
  'ai-followup-1-sent':    { tone: '',     what: 'First nudge sent, after a day with no reply.' },
  'ai-followup-2-sent':    { tone: '',     what: 'Second and last nudge sent, a week after the first. No more nudges.' },
  'ai-followups-stopped':  { tone: '',     what: 'No more nudges (they said no, or asked not to be followed up). The bot still answers if they text.' },
  'ai-needs-human':        { tone: 'warn', what: 'A person has this conversation. The bot writes nothing for this lead until you remove the tag.' },
  'ai-follow-up-promised': { tone: 'warn', what: 'The bot told them a person would do something. Do it, then remove the tag.' },
  'ai-liability-flag':     { tone: 'warn', what: 'The bot sent a text you should read (see the note). Remove the tag once you have.' },
  'ai-dnd-review-needed':  { tone: 'warn', what: 'Texts to this number are blocked but nothing shows they asked to stop. Check whether the block is a mistake.' },
  'ai-opted-out':          { tone: 'bad',  what: 'They asked to stop. Nothing texts them. Only a person removes this, and only if they ask to hear from you again.' },
  'ai-order-link-sent':    { tone: '',     what: 'The bot took their order by text and sent the pay link. Not paid yet (see the note for what they ordered).' },
  'ai-order-placed':       { tone: 'good', what: 'A paid order from this phone number, by text or on the website. Nudges stop.' },
};

/** Tags that mean a person has something to do. These fill the inbox's "Needs you" tab. */
export const NEEDS_PERSON = ['ai-needs-human', 'ai-follow-up-promised', 'ai-liability-flag', 'ai-dnd-review-needed'];
/** With any of these the bot sends no more nudges. */
export const DRIP_DONE = ['ai-followup-2-sent', 'ai-opted-out', 'ai-needs-human', 'ai-followups-stopped', 'ai-order-placed'];

export const cleanTag = (tag) => String(tag || '').toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);

const DIGITS = sql`regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')`;

let ready;
export function tagTables() {
  return (ready ??= (async () => {
    await textTables();
    await sql`alter table if exists leads add column if not exists bot_hold text`;
    await sql`alter table if exists leads add column if not exists starred boolean not null default false`;
    await sql`alter table if exists activities add column if not exists by text`;
    await sql`create table if not exists lead_tags (
      lead_id bigint not null references leads(id) on delete cascade, tag text not null,
      added_by text, created_at timestamptz not null default now(), primary key (lead_id, tag))`;
    await sql`create index if not exists lead_tags_tag_idx on lead_tags (tag)`;
    await sql`create table if not exists funnel_events (
      lead_id bigint not null references leads(id) on delete cascade, event text not null,
      at timestamptz not null default now(), primary key (lead_id, event))`;
    // Leads from before tags existed get the tags their old settings stand for.
    await sql`insert into lead_tags (lead_id, tag, added_by) select id, 'ai-outreach-eligible', 'earlier setting' from leads where text_ok on conflict do nothing`;
    await sql`insert into lead_tags (lead_id, tag, added_by) select id, 'ai-needs-human', 'earlier setting' from leads where bot_hold is not null on conflict do nothing`;
    await sql`insert into lead_tags (lead_id, tag, added_by) select l.id, 'ai-opted-out', 'earlier setting' from leads l
              where exists (select 1 from text_optouts o where o.phone = right(${DIGITS}, 10)) on conflict do nothing`;
    await sql`insert into lead_tags (lead_id, tag, added_by) select distinct t.lead_id, 'ai-outreach-sent', 'earlier setting' from texts t
              where t.lead_id is not null and t.direction = 'out' and t.sent_by like 'Bot%' on conflict do nothing`;
    await sql`insert into funnel_events (lead_id, event, at) select lead_id, 'reached', min(created_at) from texts
              where lead_id is not null and direction = 'out' group by lead_id on conflict do nothing`;
    await sql`insert into funnel_events (lead_id, event, at) select lead_id, 'responded', min(created_at) from texts
              where lead_id is not null and direction = 'in' group by lead_id on conflict do nothing`;
    await noContactSetup();
  })().catch((e) => { ready = null; throw e; }));
}

export async function tagsOf(leadId, db = sql) {
  await tagTables();
  return (await db`select tag from lead_tags where lead_id = ${leadId} order by created_at, tag`).map((r) => r.tag);
}

/**
 * Puts a tag on a lead. The few tags that stand for a setting switch that setting too, so the
 * tag and the setting can never disagree. Returns true when the tag was not there before.
 */
export async function addTag(leadId, rawTag, { by = 'Bot', why = null, db = sql } = {}) {
  const tag = cleanTag(rawTag);
  if (!leadId || !tag) return false;
  await tagTables();
  const added = await db`insert into lead_tags (lead_id, tag, added_by) values (${leadId}, ${tag}, ${by})
                         on conflict do nothing returning tag`;
  if (tag === 'ai-outreach-eligible') await db`update leads set text_ok = true, updated_at = now() where id = ${leadId}`;
  if (tag === 'ai-needs-human') {
    await db`update leads set bot_hold = coalesce(bot_hold, ${why || 'a person has this conversation'}), starred = true,
               next_follow_up = ${today()}, updated_at = now() where id = ${leadId}`;
    await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`.catch(() => {});
  }
  if (tag === 'ai-opted-out') {
    await db`insert into text_optouts (phone) select right(${DIGITS}, 10) from leads l
             where l.id = ${leadId} and length(${DIGITS}) >= 10 on conflict do nothing`;
    await db`update leads set status = 'do_not_call', next_follow_up = null, updated_at = now() where id = ${leadId}`;
    await db`update bot_drafts set status = 'dismissed' where lead_id = ${leadId} and status in ('draft', 'queued')`.catch(() => {});
  }
  if (['ai-follow-up-promised', 'ai-liability-flag', 'ai-dnd-review-needed'].includes(tag)) {
    await db`update leads set starred = true, updated_at = now() where id = ${leadId}`;
  }
  return added.length > 0;
}

/** Takes a tag off a lead, and undoes the setting it stands for. */
export async function removeTag(leadId, rawTag, { db = sql } = {}) {
  const tag = cleanTag(rawTag);
  if (!leadId || !tag) return false;
  await tagTables();
  const gone = await db`delete from lead_tags where lead_id = ${leadId} and tag = ${tag} returning tag`;
  if (tag === 'ai-outreach-eligible') await db`update leads set text_ok = false, updated_at = now() where id = ${leadId}`;
  if (tag === 'ai-needs-human') await db`update leads set bot_hold = null, updated_at = now() where id = ${leadId}`;
  if (tag === 'ai-opted-out') {
    await db`delete from text_optouts where phone = (select right(${DIGITS}, 10) from leads l where l.id = ${leadId})`;
    await db`update leads set status = 'messaged', updated_at = now() where id = ${leadId} and status = 'do_not_call'`;
  }
  return gone.length > 0;
}

/** A note on the lead, shown under Notes. The bot leaves one whenever it tags, stops or flags. */
export async function addNote(leadId, body, { by = 'Bot', db = sql } = {}) {
  const text = String(body || '').trim().slice(0, 2000);
  if (!leadId || !text) return;
  await tagTables();
  await db`insert into activities (lead_id, outcome, notes, by) values (${leadId}, 'note', ${text}, ${by})`;
}

export const star = (leadId, db = sql) => db`update leads set starred = true where id = ${leadId}`;

/** Records the first time a lead was texted, replied or ordered. Counted once each, when it happens. */
export async function funnel(leadId, event, db = sql) {
  if (!leadId) return;
  await tagTables();
  await db`insert into funnel_events (lead_id, event) values (${leadId}, ${event}) on conflict do nothing`;
}
