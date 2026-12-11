import { sql } from './db';
import { mailOwner } from './mail';

import { GROUPS, reminderText } from './recordsWords';
import { logged } from './log.js';

export { GROUPS };

const ago = (years) => sql`now() - make_interval(years => ${years})`;
const none = (e) => {
  if (e.code === '42P01') return [{ n: 0, oldest: null }];
  throw e;
}; // table not made yet

// One "where" per group, used both to count and to delete, so the two can never disagree.
const OLD_LEADS = sql`l.status <> 'do_not_call'
  and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-order-placed')
  and greatest(l.found_at, coalesce(l.last_contacted_at, l.found_at)) < ${ago(1)}
  and not exists (select 1 from texts t where t.lead_id = l.id and t.created_at >= ${ago(1)})
  and not exists (select 1 from activities a where a.lead_id = l.id and a.created_at >= ${ago(1)})`;
const OLD_CONSENTS = sql`coalesce(c.yes_at, c.asked_at) < ${ago(5)}
  and not exists (select 1 from texts t where t.phone = c.phone and t.created_at >= ${ago(5)})`;

/** Every group with how many records are past their period and the date of the oldest. */
export async function pastDue() {
  const one = async (q) => (await q.catch(none))[0];
  const orders = await one(sql`select count(*)::int as n, min(created_at) as oldest from orders where created_at < ${ago(2)}`);
  const leads = await one(sql`select count(*)::int as n, min(l.found_at) as oldest from leads l where ${OLD_LEADS}`);
  const texts = await one(sql`select count(*)::int as n, min(created_at) as oldest from texts where created_at < ${ago(5)}`);
  const emails = await one(sql`select count(*)::int as n, min(created_at) as oldest from emails where created_at < ${ago(5)}`);
  const consents = await one(sql`select count(*)::int as n, min(c.asked_at) as oldest from text_consents c where ${OLD_CONSENTS}`);
  const optouts = await one(sql`select count(*)::int as n, min(created_at) as oldest from text_optouts where created_at < ${ago(10)}`);
  const kept = await one(sql`select count(*)::int as n, min(added_at) as oldest from no_contact where added_at < ${ago(10)}`);
  const dnc = await one(sql`select count(*)::int as n, min(updated_at) as oldest from leads where status = 'do_not_call' and updated_at < ${ago(10)}`);
  const oldest = (...d) => d.filter(Boolean).sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] || null;
  const counts = {
    orders: { count: orders.n, oldest: orders.oldest },
    leads: { count: leads.n, oldest: leads.oldest },
    texts: { count: texts.n + emails.n + consents.n, oldest: oldest(texts.oldest, emails.oldest, consents.oldest) },
    stops: { count: optouts.n + dnc.n + kept.n, oldest: oldest(optouts.oldest, dnc.oldest, kept.oldest) },
  };
  return GROUPS.map((g) => ({ ...g, ...counts[g.id] }));
}

/** Deletes everything in one group that is past its period. Returns how many records went. */
export async function deleteOld(id) {
  const n = (rows) => rows.length;
  if (id === 'orders') return n(await sql`delete from orders where created_at < ${ago(2)} returning id`);
  if (id === 'leads') return n(await sql`delete from leads l where ${OLD_LEADS} returning l.id`);
  if (id === 'texts') {
    return (
      n(await sql`delete from texts where created_at < ${ago(5)} returning id`) +
      n(await sql`delete from emails where created_at < ${ago(5)} returning id`.catch(logged('records: old emails', []))) +
      n(await sql`delete from text_consents c where ${OLD_CONSENTS} returning c.phone`)
    );
  }
  if (id === 'stops') {
    return (
      n(await sql`delete from no_contact where added_at < ${ago(10)} returning phone`.catch(logged('records: database update', []))) +
      n(await sql`delete from text_optouts where created_at < ${ago(10)} returning phone`) +
      n(await sql`delete from leads where status = 'do_not_call' and updated_at < ${ago(10)} returning id`)
    );
  }
  return 0;
}

/** Emails the reminder. Called by the daily job on the first of each month. */
export async function sendReminder() {
  const groups = await pastDue();
  const due = groups.filter((g) => g.count > 0).reduce((n, g) => n + g.count, 0);
  return mailOwner({
    subject: due ? `Records to delete this month: ${due} past their keeping period` : 'Monthly records check: nothing to delete',
    text: reminderText(groups),
  });
}
