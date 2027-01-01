import { cache } from 'react';
import { safe, sql } from './db';
import { OUTCOMES } from './outcomes';
import { lockedAmong, lockedSql } from './closer';
import { isSpanish } from './lang.js';
import { DONE_STATUSES, MISSED_CALLS, OFF_TAGS, PRIORITY_CAMPAIGNS, onPriority, priorityOrder } from './priorityRules';

// Priority Leads (Thomas, 2026-12-17): who is on it now, in call order (lib/priorityRules.js says why).
// One read: every lead that texted us at least once and is not finished, with how many texts they sent,
// their newest text, their newest call and its outcome, their call back and their tags. Small rows
// only (no flyers, no texts' words), so the menu's count and the page cost little to read.

/** Outcomes that are a call (what "called since their last text" counts). */
export const CALL_KEYS = Object.keys(OUTCOMES).filter((k) => ['call', 'both'].includes(/** @type {any} */ (OUTCOMES)[k].kind) && k !== 'note');

/**
 * @typedef {{ id: number, ref: string, campaign: string | null, business: string, phone: string, trade: string | null, city: string | null, status: string, owner: string | null,
 *   email: string | null, replies: number, replied_at: Date | null, called_at: Date | null, last_call: string | null, call_back_at: Date | null,
 *   call_back_by: string | null, tags: string[] }} PriorityLead
 */

/** Every lead that may be on Priority Leads, before the rules pick. @returns {Promise<PriorityLead[]>} */
const candidates = cache(
  async () =>
    /** @type {Promise<PriorityLead[]>} */ (
      safe(
        sql`
    with r as (
      select t.lead_id, count(*)::int as replies, max(t.created_at) as replied_at
      from texts t where t.direction = 'in' and t.lead_id is not null group by t.lead_id
    )
    select l.id, l.ref, l.campaign, l.business, l.phone, l.trade, l.city, l.status, l.owner, l.email, l.call_back_at, l.call_back_by,
           r.replies, r.replied_at, c.outcome as last_call, c.created_at as called_at,
           coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = l.id), '{}') as tags
    from r join leads l on l.id = r.lead_id
    left join lateral (select a.outcome, a.created_at from activities a
                       where a.lead_id = l.id and a.outcome in ${sql(CALL_KEYS)} order by a.created_at desc limit 1) c on true
    where l.status not in ${sql(DONE_STATUSES)} and l.campaign in ${sql(PRIORITY_CAMPAIGNS)}`,
        [],
      )
    ),
);

/** Only what this person may work: a partner never sees the owner's locked leads (lib/closer.js), which
 *  they can't call or text (Thomas, 2026-12-31). @param {PriorityLead[]} rows @param {boolean} owner */
async function open(rows, owner) {
  if (owner || !rows.length) return rows;
  const locked = await lockedAmong(rows.map((l) => Number(l.id)));
  return rows.filter((l) => !locked.has(Number(l.id)));
}

/** Priority Leads now, in call order. @param {Date} [now] @param {boolean} [owner] false: for a partner */
export async function priorityLeads(now = new Date(), owner = true) {
  return priorityOrder(
    await open(
      (await candidates()).filter((l) => onPriority(l, now)),
      owner,
    ),
    now,
  );
}

/**
 * For the menu (every page, every 30 seconds while open): the same rules as onPriority(), counted by the
 * database so only two numbers come back, never a row per lead (Neon's free plan meters data sent).
 * test/priority.test.mjs checks it agrees with priorityLeads().
 */
export const priorityCounts = cache(async (/** @type {boolean} */ owner = true) => {
  const [row] = await sql`${onList(owner)}
    select count(*)::int as priority, count(*) filter (where call_back_at <= now())::int as "callBacks" from on_list`;
  return { priority: Number(row?.priority || 0), callBacks: Number(row?.callBacks || 0) };
});

/** The ids the database's rules put on the list, for the test that they match onPriority(). */
export async function priorityIdsByDatabase(owner = true) {
  return (await sql`${onList(owner)} select id from on_list`).map((/** @type {any} */ r) => Number(r.id));
}

/** onPriority() in SQL, as a "with ... on_list" to select from. */
function onList(owner = true) {
  return sql`
    with r as (
      select t.lead_id, count(*)::int as replies, max(t.created_at) as replied_at
      from texts t where t.direction = 'in' and t.lead_id is not null group by t.lead_id
    ), c as (
      select l.id, l.call_back_at, r.replied_at, lc.outcome, lc.created_at as called_at
      from r join leads l on l.id = r.lead_id
      left join lateral (select a.outcome, a.created_at from activities a
                         where a.lead_id = l.id and a.outcome in ${sql(CALL_KEYS)} order by a.created_at desc limit 1) lc on true
      where l.status not in ${sql(DONE_STATUSES)} and l.campaign in ${sql(PRIORITY_CAMPAIGNS)}
        and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ${sql(OFF_TAGS)})
        ${owner ? sql`` : sql`and not ${lockedSql()}`}
    ), on_list as (
      select * from c
      where called_at is null
         or replied_at > called_at
         or (call_back_at is not null and call_back_at <= now())
         or (call_back_at is null and outcome in ${sql(MISSED_CALLS)}
             and (called_at at time zone 'America/Phoenix')::date < (now() at time zone 'America/Phoenix')::date)
    )`;
}

/** Call backs set for later (not due yet), soonest first: the reminders list under Up next. */
/** @param {Date} [now] @param {boolean} [owner] */
export async function laterCallBacks(now = new Date(), owner = true) {
  const rows = (await candidates()).filter((l) => l.call_back_at && new Date(l.call_back_at) > now && !onPriority(l, now) && !l.tags.some((t) => OFF_TAGS.includes(t)));
  return (await open(rows, owner)).sort((a, b) => new Date(/** @type {any} */ (a.call_back_at)).getTime() - new Date(/** @type {any} */ (b.call_back_at)).getTime());
}

/**
 * "English only" on Priority Leads (Thomas, 2026-12-17): the ids of these leads that are Spanish, the
 * same test as the "Spanish" mark (their ad) or the bot's own choice of language (their texts to us).
 * Read only while the switch is on, and only for the leads on the list: their whole ad (the same text the
 * "Spanish" mark reads, so a lead marked Spanish is always hidden: E&P PRO, 12-19, was missed when only
 * the first 600 letters were read) and the start of their first texts.
 * @param {number[]} ids @returns {Promise<Set<number>>}
 */
export async function spanishOf(ids) {
  if (!ids.length) return new Set();
  const rows = await sql`
    select l.id, coalesce(l.post_text, '') as ad,
           (select string_agg(left(t.body, 200), ' ') from (select body from texts where lead_id = l.id and direction = 'in' order by created_at limit 5) t) as said
    from leads l where l.id = any(${ids})`;
  return new Set(rows.filter((/** @type {any} */ r) => isSpanish(r.ad) || isSpanish(r.said)).map((/** @type {any} */ r) => Number(r.id)));
}
