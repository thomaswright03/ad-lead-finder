import { sql, today, TZ } from './db';
import { ensureSchema } from './schema';
import { LAST_STEP, shapeSteps } from './textStepsRules';

// "Where text conversations stop" on Results (Thomas, 2026-12-11): for the leads whose first text
// from us went out in the period, how far each conversation got. Our texts are numbered in order
// with the nudges left out (a nudge is a sent bot draft of kind followup1 or followup2 with the same
// words), and each number shows the newest real message sent at that place. Two reads, kept for
// five minutes per period, so the page's refresh every 30 seconds does not repeat them.
const KEEP_MS = 5 * 60 * 1000;
/** @type {Map<number, { at: number, value: ReturnType<typeof shapeSteps> }>} */
const kept = new Map();

/** @param {number} days */
async function read(days) {
  await ensureSchema();
  const from = sql`(${today()}::date - ${days - 1}::int)`;
  const firsts = sql`
    select lead_id from texts where direction = 'out' and lead_id is not null
    group by lead_id having (min(created_at) at time zone ${TZ})::date >= ${from}`;
  const steps = await sql`
    with firsts as (${firsts}),
    conv as (
      select x.lead_id, x.body, x.created_at,
             row_number() over (partition by x.lead_id order by x.created_at, x.id) as n,
             lead(x.created_at) over (partition by x.lead_id order by x.created_at, x.id) as next_at,
             count(*) over (partition by x.lead_id) as last_n
      from texts x join firsts f on f.lead_id = x.lead_id
      where x.direction = 'out'
        and not exists (select 1 from bot_drafts d where d.lead_id = x.lead_id and d.status = 'sent' and d.kind like 'followup%' and d.body = x.body))
    select least(c.n, ${LAST_STEP})::int as step,
           count(distinct c.lead_id)::int as reached,
           count(distinct c.lead_id) filter (where exists (
             select 1 from texts i where i.lead_id = c.lead_id and i.direction = 'in' and i.created_at > c.created_at
               and (c.next_at is null or i.created_at < c.next_at)
               -- an answer that came after a nudge belongs to the nudge, not to this text
               and not exists (select 1 from bot_drafts d where d.lead_id = c.lead_id and d.status = 'sent' and d.kind like 'followup%'
                               and d.sent_at > c.created_at and d.sent_at < i.created_at)))::int as answered,
           count(distinct c.lead_id) filter (where c.n = c.last_n
             and not exists (select 1 from lead_tags g where g.lead_id = c.lead_id and g.tag = 'ai-order-link-sent'))::int as stopped,
           (array_agg(left(c.body, 240) order by c.created_at desc))[1] as sample
    from conv c group by 1 order by 1`;
  const [totals] = await sql`
    with firsts as (${firsts})
    select (select count(*) from firsts)::int as texted,
           (select count(distinct g.lead_id) from lead_tags g join firsts f on f.lead_id = g.lead_id where g.tag = 'ai-order-link-sent')::int as links,
           (select count(distinct g.lead_id) from lead_tags g join firsts f on f.lead_id = g.lead_id where g.tag = 'ai-order-placed')::int as paid,
           (select coalesce(json_agg(n), '[]'::json) from (
              select d.kind, count(distinct d.lead_id)::int as sent,
                     count(distinct d.lead_id) filter (where exists (
                       select 1 from texts i where i.lead_id = d.lead_id and i.direction = 'in' and i.created_at > d.sent_at))::int as answered,
                     (array_agg(left(d.body, 240) order by d.sent_at desc))[1] as sample
              from bot_drafts d join firsts f on f.lead_id = d.lead_id
              where d.status = 'sent' and d.kind like 'followup%' group by d.kind) n) as nudges`;
  const nudges = typeof totals.nudges === 'string' ? JSON.parse(totals.nudges) : totals.nudges;
  return shapeSteps({ texted: totals.texted, links: totals.links, paid: totals.paid, steps: /** @type {any} */ (steps), nudges });
}

/** The section's numbers for the last `days` days, or null when they could not be read. @param {number} days */
export async function textSteps(days) {
  const had = kept.get(days);
  if (had && Date.now() - had.at < KEEP_MS) return had.value;
  try {
    const value = await read(days);
    kept.set(days, { at: Date.now(), value });
    return value;
  } catch (e) {
    console.error('Where text conversations stop not counted:', /** @type {Error} */ (e).message);
    return null;
  }
}
