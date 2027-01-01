import { cache } from 'react';
import { TZ, safe, sql, today } from './db';
import { OPEN } from './outcomes';
import { NEEDS_PERSON, notCaredFor } from './tags';
import { personByName } from './people';
import { logged } from './log.js';
import { dncDueSql, listedSql } from './dnc';
import { knownSql, lockedSql } from './closer';
import { textableSql } from './lineCheck';
import { priorityCounts } from './priority';

// Live numbers for the pipeline strip (components/Pipeline.js). Every count is "how many are at
// this stop right now". Each query is on its own and falls back to 0, so a table that does not
// exist yet (orders, payouts) never breaks the Call today page.

const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
const tag = (t) => sql`exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = ${t})`;
const one = async (query) => Number((await safe(query, []))[0]?.n) || 0;

// Which leads are at a step. The strip's number and the list a stop opens both use these, so they agree.
const AT = {
  // Added today, with or without a phone number: the same count as "Leads found" on Results.
  new: () => sql`from leads l where (l.found_at at time zone ${TZ})::date = ${today()}`,
  // Got the first text and has not answered it yet.
  waiting: () => sql`from leads l join text_consents c on c.phone = ${DIGITS}
    where c.yes_at is null and c.asked_at > now() - interval '14 days' and l.status <> 'do_not_call'`,
  // Answered, and no pay link yet: the bot is taking the order.
  talking: () => sql`from leads l join text_consents c on c.phone = ${DIGITS}
    where c.yes_at is not null and l.status <> 'do_not_call'
      and not ${tag('ai-order-link-sent')} and not ${tag('ai-order-placed')} and not ${tag('ai-opted-out')}
      and exists (select 1 from texts t where t.lead_id = l.id and t.created_at > now() - interval '14 days')`,
  // Has the pay link and has not paid yet.
  pay: () => sql`from leads l where ${tag('ai-order-link-sent')} and not ${tag('ai-order-placed')} and l.status <> 'do_not_call'`,
};
const isStep = (step) => Object.hasOwn(AT, String(step));

/** The ids of the leads at one step ('new', 'waiting', 'talking', 'pay'); null for anything else. */
export async function leadsAt(step) {
  if (!isStep(step)) return null;
  return (await safe(sql`select l.id ${AT[step]()}`, [])).map((r) => Number(r.id));
}

// Open call leads that are due today (a number on the Do Not Call list, or one not confirmed to get
// texts, is never one of them), and
// how many of those still need the Do Not Call check. The same rules as the Call today queue.
const TO_CALL = () =>
  sql`from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and (l.next_follow_up is null or l.next_follow_up <= ${today()}) and not ${listedSql()} and ${textableSql()} and not ${knownSql()}`;
const DNC_DUE = () => sql`from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and ${dncDueSql()} and not ${listedSql()} and ${textableSql()} and not ${knownSql()}`;

/** SQL: only `mine`'s leads (alias l), or every lead when `mine` is ''. A salesperson's menu counts
 *  only their own leads (Thomas, 2026-12-11). */
const ownedBy = (/** @type {string} */ mine) => (mine ? sql`and lower(trim(l.owner)) = lower(trim(${mine}))` : sql``);

// Counted once for a page, however many parts of it (the menu, the strip) ask.
const counted = cache(async (/** @type {boolean} */ owner, /** @type {string} */ name, /** @type {string} */ mine) => {
  // A partner's counts leave out the owner's locked leads, which they do not see (Thomas, 2026-12-31).
  const theirs = mine ? ownedBy(mine) : owner ? sql`` : sql`and not ${lockedSql()}`;
  const person = owner ? null : await personByName(name).catch(logged('pipeline: personByName()', null));
  const [newToday, toCall, dncDue, waiting, talking, payLink, needsYou, making, stuck, sent, owedCents] = await Promise.all([
    one(sql`select count(*)::int as n ${AT.new()}`),
    one(sql`select count(*)::int as n ${TO_CALL()}`),
    one(sql`select count(*)::int as n ${DNC_DUE()}`),
    one(sql`select count(*)::int as n ${AT.waiting()} ${theirs}`),
    one(sql`select count(*)::int as n ${AT.talking()} ${theirs}`),
    one(sql`select count(*)::int as n ${AT.pay()} ${theirs}`),
    mine
      ? one(sql`select count(distinct g.lead_id)::int as n from lead_tags g join leads l on l.id = g.lead_id
                where g.tag = 'ai-needs-human' and ${notCaredFor()} ${ownedBy(mine)}`)
      : one(sql`select count(distinct g.lead_id)::int as n from lead_tags g where g.tag in ${sql(NEEDS_PERSON)} and ${notCaredFor()}`),
    one(sql`select count(*)::int as n from orders where status = 'paid' and flyer_status is null`),
    one(sql`select count(*)::int as n from orders where status = 'paid' and flyer_status in ('needs_photo', 'failed')`),
    one(sql`select count(*)::int as n from orders where flyer_status = 'done' and flyer_made_at > now() - interval '30 days'`),
    owner
      ? one(sql`select coalesce(sum(cents), 0)::int as n from payouts where paid_out_at is null and removed_at is null`)
      : person
        ? one(sql`select coalesce(sum(cents), 0)::int as n from payouts where paid_out_at is null and removed_at is null and person = ${person.key}`)
        : 0,
  ]);
  // Priority Leads (Thomas, 2026-12-17): not a salesperson's step, so not read for one.
  const { priority, callBacks } = mine ? { priority: 0, callBacks: 0 } : await priorityCounts(owner).catch(logged('pipeline: priorityCounts()', { priority: 0, callBacks: 0 }));
  return { newToday, toCall, dncDue, waiting, talking, needsYou, payLink, priority, callBacks, making, stuck, sent, owedCents };
});

/** `mine`: a salesperson's name, to count only their own leads at First text, Order by text, Pay and Needs you. */
export const pipelineCounts = ({ owner = true, name = '', mine = '' } = {}) => counted(Boolean(owner), String(name || ''), String(mine || ''));
