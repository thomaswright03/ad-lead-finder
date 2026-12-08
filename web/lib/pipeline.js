import { TZ, safe, sql, today } from './db';
import { OPEN } from './outcomes';
import { NEEDS_PERSON } from './tags';
import { personByName } from './people';

// Live numbers for the pipeline strip (components/Pipeline.js). Every count is "how many are at
// this stop right now". Each query is on its own and falls back to 0, so a table that does not
// exist yet (orders, payouts) never breaks the Call today page.

const DIGITS = sql`right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)`;
const tag = (t) => sql`exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = ${t})`;
const one = async (query) => Number((await safe(query, []))[0]?.n) || 0;

/** `toCall` and `dncDue` are already counted by the page, so they are passed in. */
export async function pipelineCounts({ toCall = 0, dncDue = 0, owner = true, name = '' } = {}) {
  const person = owner ? null : await personByName(name).catch(() => null);
  const [newToday, waiting, talking, needsYou, payLink, making, stuck, sent, owedCents] = await Promise.all([
    one(sql`select count(*)::int as n from leads l where l.kind = 'call' and (l.found_at at time zone ${TZ})::date = ${today()}`),
    // Got the first text and has not answered it yet.
    one(sql`select count(*)::int as n from leads l join text_consents c on c.phone = ${DIGITS}
            where c.yes_at is null and c.asked_at > now() - interval '14 days' and l.status <> 'do_not_call'`),
    // Answered, and no pay link yet: the bot is taking the order.
    one(sql`select count(*)::int as n from leads l join text_consents c on c.phone = ${DIGITS}
            where c.yes_at is not null and l.status <> 'do_not_call'
              and not ${tag('ai-order-link-sent')} and not ${tag('ai-order-placed')} and not ${tag('ai-opted-out')}
              and exists (select 1 from texts t where t.lead_id = l.id and t.created_at > now() - interval '14 days')`),
    one(sql`select count(distinct g.lead_id)::int as n from lead_tags g where g.tag in ${sql(NEEDS_PERSON)}`),
    one(sql`select count(*)::int as n from leads l where ${tag('ai-order-link-sent')} and not ${tag('ai-order-placed')} and l.status <> 'do_not_call'`),
    one(sql`select count(*)::int as n from orders where status = 'paid' and flyer_status is null`),
    one(sql`select count(*)::int as n from orders where status = 'paid' and flyer_status in ('needs_photo', 'failed')`),
    one(sql`select count(*)::int as n from orders where flyer_status = 'done' and flyer_made_at > now() - interval '30 days'`),
    owner
      ? one(sql`select coalesce(sum(cents), 0)::int as n from payouts where paid_out_at is null and removed_at is null`)
      : person ? one(sql`select coalesce(sum(cents), 0)::int as n from payouts where paid_out_at is null and removed_at is null and person = ${person.key}`) : 0,
  ]);
  return { newToday, toCall, dncDue, waiting, talking, needsYou, payLink, making, stuck, sent, owedCents };
}
