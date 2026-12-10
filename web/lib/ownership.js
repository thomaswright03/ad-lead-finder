import { sql, TZ } from './db';
import { addNote } from './tags';

// Whose call list a lead is on (Thomas, 2026-12-10). New leads are one shared pool: the lead at the
// top of someone's Call today is held for them (lib/holds.js) and shows as taken for everyone else.
// The first person to call, text or import a lead owns it (leads.owner, lib/people.js worked()):
// its callbacks and follow-ups come up only in their Call today. A call-back lead its owner has not
// followed up for RELEASE_DAYS after its follow-up day goes back to the shared pool by itself, with a
// warning on their Call today the day before; the owner can also move one lead (the lead's page) or
// all of a person's leads (Payouts) to the pool or to someone else. Commission follows the owner at
// the moment of sale (lib/payoutRules.js creditFor): a lead back in the pool starts again.

export const RELEASE_DAYS = 3;
// Only leads that wait for a person to phone them go back to the pool. A lead that said yes to
// texts is the bot's to work, and its owner keeps it however long that takes.
export const CALLBACK_STATUSES = ['new', 'attempted', 'callback'];

/** SQL: the day this lead's follow-up was due (its follow-up day, else the owner's last action). */
const dueDay = sql`coalesce(l.next_follow_up, (coalesce(l.owner_at, l.owner_since, l.updated_at) at time zone ${TZ})::date)`;
const today = sql`(now() at time zone ${TZ})::date`;

/** SQL text: true when someone other than `me` owns this lead (alias l). */
export const ownedByOtherSql = (/** @type {string} */ me) => sql`coalesce(l.owner is not null and lower(trim(l.owner)) <> lower(trim(${me || ''})), false)`;

/** Sends back to the shared pool every call-back lead whose owner let it sit RELEASE_DAYS past its
 *  follow-up day. Safe to run at any time and from anywhere: each lead is released once. */
export async function releaseStale() {
  const gone = await sql`
    with stale as (
      select l.id, l.owner from leads l
      where l.kind = 'call' and l.owner is not null and l.status in ${sql(CALLBACK_STATUSES)}
        and ${dueDay} + ${RELEASE_DAYS}::int <= ${today}
      for update skip locked
    ), freed as (
      update leads l set owner = null, owner_since = null, owner_at = null, updated_at = now()
      from stale s where l.id = s.id returning l.id, s.owner
    )
    select id, owner from freed`;
  for (const r of gone) {
    await sql`insert into lead_touches (lead_id, person, kind) values (${r.id}, ${r.owner}, 'released')`;
    await addNote(r.id, `Back in the shared pool: ${r.owner} had not followed up for ${RELEASE_DAYS} days after the follow-up day. Anyone may call it now.`, { by: 'App' });
  }
  return gone.length;
}

/** `me`'s call-back leads that go back to the pool tomorrow (or today) unless they act: the warning
 *  on their Call today. */
export async function goingBackSoon(/** @type {string} */ me) {
  if (!me) return [];
  return sql`
    select l.id, l.ref, l.business, (${dueDay} + ${RELEASE_DAYS}::int) as release_day from leads l
    where l.kind = 'call' and lower(trim(l.owner)) = lower(trim(${me})) and l.status in ${sql(CALLBACK_STATUSES)}
      and ${dueDay} + ${RELEASE_DAYS}::int <= ${today} + 1
    order by release_day, l.business limit 20`;
}

/**
 * Moves every open lead `from` owns to `to` (a person's name), or to the shared pool when `to` is
 * empty. Sold and closed leads stay with whoever sold or closed them. Returns how many moved.
 * @param {string} from @param {string | null} to @param {string} by
 */
export async function moveAll(from, to, by) {
  const name = String(from || '').trim();
  const dest = String(to || '').trim() || null;
  if (!name || (dest && dest.toLowerCase() === name.toLowerCase())) return 0;
  const moved = await sql`
    update leads l set owner = ${dest}, owner_since = ${dest ? sql`now()` : null}, owner_at = ${dest ? sql`now()` : null}, updated_at = now()
    where lower(trim(l.owner)) = lower(${name}) and l.status in ${sql(['new', 'attempted', 'messaged', 'callback', 'interested', 'mockup_sent'])}
    returning l.id`;
  for (const { id } of moved) {
    await sql`insert into lead_touches (lead_id, person, kind) values (${id}, ${dest || name}, ${dest ? 'given' : 'released'})`;
    await addNote(
      id,
      dest
        ? `Moved from ${name} to ${dest} by ${by || 'the owner'}. Sales paid from now on count for ${dest}.`
        : `Moved from ${name} back to the shared pool by ${by || 'the owner'}.`,
      {
        by: by || 'App',
      },
    );
  }
  return moved.length;
}

/** The owner sends one lead back to the shared pool. */
export async function release(/** @type {number} */ leadId, /** @type {string} */ by) {
  const [r] = await sql`
    with old as (select id, owner from leads where id = ${leadId} and owner is not null for update)
    update leads l set owner = null, owner_since = null, owner_at = null, updated_at = now() from old where l.id = old.id returning old.owner`;
  if (!r) return false;
  await sql`insert into lead_touches (lead_id, person, kind) values (${leadId}, ${r.owner}, 'released')`;
  await addNote(leadId, `Moved from ${r.owner} back to the shared pool by ${by || 'the owner'}.`, { by: by || 'App' });
  return true;
}
