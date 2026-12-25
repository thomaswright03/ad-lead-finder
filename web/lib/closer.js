import { sql } from './db';
import { ensureSchema } from './schema';
import { addNote, addTag, NEEDS_PERSON, notCaredFor } from './tags';
import { reassign } from './people';
import { ALMOST_DAYS, TAKEN_TAG, almostDue } from './closerRules.js';
import { HAND_TAGS } from './handTestRules.js';

// "Interested, never bought" (Thomas, 2026-12-11): the list under Messages (Order by text stage) that Drew works.
// Which leads are on it is the database function closer_listed() (db/schema.sql), with the rules in
// lib/closerRules.js. The owner's own "I know them" leads are closed to everyone else until they are
// on it (closer_locked()). Everything here is read only when a page opens: no polling, and only the
// few columns each row shows, so it costs little Neon transfer.

// The same rule as closer_intro() in db/schema.sql, written out so the database answers it for a whole
// list at once: calling the function for each of 30,000 leads took over a second a query (2026-12-25).
const INTRO = () => sql`(exists (select 1 from public.activities i where i.lead_id = l.id and i.outcome = 'know_them')
  or exists (select 1 from public.text_consents ic where ic.intro and ic.phone = right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)))`;

/** SQL: true when this lead (alias l) is closed to anyone but the owner. */
export const lockedSql = () => sql`(${INTRO()} and public.closer_locked(l.id))`;
/** SQL (alias l): an "I know them" lead, or one set aside for the owner's hand test (lib/handTestRules.js).
 *  It never goes to the Call section, for anyone, the owner included, and the auto "I know them"
 *  sender passes it over: the texts work it from here (Thomas, 2026-12-11), or the owner texts it by
 *  hand from his own phone (Thomas, 2026-12-15). */
export const knownSql = () => sql`(${INTRO()} or exists (select 1 from public.lead_tags h where h.lead_id = l.id and h.tag in ${sql(HAND_TAGS)}))`;

/** Is this one lead closed to anyone but the owner? @param {number} id */
export async function isLocked(id) {
  if (!id) return false;
  await ensureSchema();
  const [r] = await sql`select public.closer_locked(${id}) as locked`;
  return Boolean(r?.locked);
}

/** Is the lead with this phone number closed to anyone but the owner? @param {string} phone ten digits */
export async function phoneLocked(phone) {
  if (!phone) return false;
  await ensureSchema();
  const [r] = await sql`select bool_or(public.closer_locked(l.id)) as locked from leads l
                        where right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) = ${phone}`;
  return Boolean(r?.locked);
}

/** The ids of every lead closed to anyone but the owner, among these ids. @param {number[]} ids */
export async function lockedAmong(ids) {
  const list = [...new Set(ids.map(Number).filter(Boolean))];
  if (!list.length) return new Set();
  await ensureSchema();
  const rows = await sql`select l.id from leads l where l.id in ${sql(list)} and ${lockedSql()}`;
  return new Set(rows.map((/** @type {any} */ r) => Number(r.id)));
}

/**
 * The list: leads on it nobody took yet, and leads already taken from it that are still open.
 * Only the columns a row shows.
 */
export async function closerLeads() {
  await ensureSchema();
  return sql`
    with c as (
      select l.id, l.ref, l.business, l.phone, l.owner, l.trade, l.city, l.status,
             right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) as d,
             (select g.added_by from lead_tags g where g.lead_id = l.id and g.tag = ${TAKEN_TAG}) as taken_by,
             (select g.created_at from lead_tags g where g.lead_id = l.id and g.tag = ${TAKEN_TAG}) as taken_at
      from leads l
      where (l.text_ok or exists (select 1 from texts t where t.lead_id = l.id))
        and (exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = ${TAKEN_TAG})
             or public.closer_listed(l.id)
             or (exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-closed') and public.closer_almost(l.id) is not null))
    )
    select c.*, coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = c.id), '{}') as tags,
           s.replies, s.last_at, left(s.last_in, 160) as last_in, public.closer_intro(c.id) as intro,
           public.closer_almost(c.id) as almost_at,
           exists (select 1 from orders o where o.data->>'leadId' = c.id::text and o.status = 'paid') as paid
    from c
    left join lateral (
      select count(*) filter (where t.direction = 'in')::int as replies, max(t.created_at) as last_at,
             (array_agg(t.body order by t.created_at desc, t.id desc) filter (where t.direction = 'in'))[1] as last_in
      from texts t where t.phone = c.d) s on true
    order by c.taken_at is not null, s.last_at desc
    limit 200`;
}

/**
 * Someone takes a lead from the list: it is theirs from now on (Thomas, 2026-12-11: "Drew owns it on
 * take"), so a sale is credited to them at their closer share (lib/people.js). Only a lead that is
 * on the list and not taken yet.
 * @param {number} id @param {string} by
 * @returns {Promise<{ ok?: boolean, error?: string }>}
 */
export async function takeLead(id, by) {
  const name = String(by || '').trim();
  if (!id || !name) return { error: 'Nothing to take.' };
  await ensureSchema();
  const [lead] = await sql`select l.business, l.owner, public.closer_listed(l.id) as listed, public.closer_almost(l.id) as almost_at,
      exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag in ${sql(NEEDS_PERSON)}) as needs,
      (select g.added_by from lead_tags g where g.lead_id = l.id and g.tag = ${TAKEN_TAG}) as taken_by
    from leads l where l.id = ${id}`;
  if (!lead) return { error: 'That lead is gone.' };
  if (lead.taken_by) return { error: `${lead.taken_by} already took this lead.` };
  // On the list, or handed to a person by the bot (Needs you): Thomas, 2026-12-11.
  const almost = Boolean(lead.almost_at && almostDue(lead.almost_at));
  if (lead.almost_at && !almost && !lead.listed && !lead.needs) return { error: `Not yet: this one is called ${ALMOST_DAYS} days after the bot's goodbye.` };
  if (!lead.listed && !lead.needs && !almost) return { error: 'This lead is no longer on the list (they texted, bought or were closed). Reload the page.' };
  if (!(await addTag(id, TAKEN_TAG, { by: name }))) return { error: 'Someone took this lead a moment ago. Reload the page.' };
  await reassign(id, name);
  await addNote(
    id,
    `${name} took this lead from ${almost ? 'Interested, never bought (a polite no: call them, do not text)' : lead.listed ? 'Interested, never bought' : 'Needs you'}${lead.owner && lead.owner !== name ? ` (it was ${lead.owner}'s)` : ''}. It is ${name}'s now, and a sale counts for ${name}.`,
    { by: name },
  );
  return { ok: true };
}

/**
 * The numbers on a partner's "My work" page (Thomas, 2026-12-11: Drew's jobs, in order): past
 * buyers to grow, Needs you, and the Interested, never bought list, plus what this person earned
 * this month. One small read, only when the page opens (not refreshed by Live: Neon free plan).
 * @param {string} name the person the page is for ('' for the owner: no own pay line)
 */
export async function workCounts(name) {
  await ensureSchema();
  const me = String(name || '').trim();
  const [row] = await sql`
    select
      (select count(distinct o.data->>'leadId') from orders o where o.status = 'paid' and o.data->>'leadId' is not null)::int as customers,
      (select count(distinct o.data->>'leadId') from orders o
         where o.status = 'paid' and o.data->>'leadId' is not null
           and coalesce((o.data->>'paidAt')::timestamptz, o.created_at) > now() - interval '30 days')::int as new_customers,
      (select count(distinct g.lead_id) from lead_tags g join leads l on l.id = g.lead_id
         where g.tag in ${sql(NEEDS_PERSON)} and ${notCaredFor()} and l.status not in ('sold', 'do_not_call', 'not_interested', 'bad_number'))::int as needs,
      (select count(*) from leads l where (l.text_ok or exists (select 1 from texts t where t.lead_id = l.id))
         and public.closer_listed(l.id)
         and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = ${TAKEN_TAG}))::int
       + (select count(*) from lead_tags g join leads l on l.id = g.lead_id
         where g.tag = 'ai-closed' and public.closer_almost(l.id) <= now() - make_interval(days => ${ALMOST_DAYS})
           and not exists (select 1 from lead_tags k where k.lead_id = l.id and k.tag = ${TAKEN_TAG}))::int as ready,

      (select count(*) from lead_tags g join leads l on l.id = g.lead_id
         where g.tag = 'ai-closed' and public.closer_almost(l.id) > now() - make_interval(days => ${ALMOST_DAYS}))::int as almost_soon,
      (select count(*) from lead_tags g join leads l on l.id = g.lead_id
         where g.tag = ${TAKEN_TAG} and lower(trim(g.added_by)) = lower(trim(${me})) and l.status <> 'sold')::int as mine_open,
      (select coalesce(sum(p.cents), 0) from payouts p
         where lower(trim(p.person)) = lower(trim(${me})) and p.removed_at is null
           and p.paid_at >= date_trunc('month', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix')::int as month_cents,
      (select count(*) from payouts p
         where lower(trim(p.person)) = lower(trim(${me})) and p.removed_at is null
           and p.paid_at >= date_trunc('month', now() at time zone 'America/Phoenix') at time zone 'America/Phoenix')::int as month_sales`;
  return row;
}
