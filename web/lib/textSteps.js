import { sql, today, TZ } from './db';
import { ensureSchema } from './schema';
import { POINTS, shapeSteps } from './textStepsRules';

// "Where text conversations stop" on Results (Thomas, 2026-12-11): for the leads whose first text
// from us went out in the period, how far each conversation got. The points are the things the bot
// asks in every conversation (lib/textStepsRules.js POINTS); a lead is at the furthest point any of
// our texts to it reached, nudges left out (a nudge is a sent bot draft of kind followup1 or
// followup2 with the same words). Two reads, kept for five minutes per period, so the page's refresh
// every 30 seconds does not repeat them.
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
  const [, p2, p3, p4, p5] = POINTS.map((p) => p.match);
  const steps = await sql`
    with firsts as (${firsts}),
    ours as (
      select x.lead_id, x.body, x.created_at, row_number() over (partition by x.lead_id order by x.created_at, x.id) as n,
             case when x.body ~* ${p5} then 5 when x.body ~* ${p4} then 4 when x.body ~* ${p3} then 3
                  when x.body ~* ${p2} or jsonb_typeof(x.pictures) = 'array' and jsonb_array_length(x.pictures) > 0 then 2 else 1 end as st
      from texts x join firsts f on f.lead_id = x.lead_id
      where x.direction = 'out'
        and not exists (select 1 from bot_drafts d where d.lead_id = x.lead_id and d.status = 'sent' and d.kind like 'followup%' and d.body = x.body)),
    per as (
      select o.lead_id, max(o.st) as far,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-order-link-sent') as link,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-opted-out') as opted
      from ours o group by o.lead_id),
    -- the newest text of the point each lead stopped at, to see whether they answered it
    last_at as (select o.lead_id, max(o.created_at) as at from ours o join per p on p.lead_id = o.lead_id and p.far = o.st group by o.lead_id)
    select k::int as step,
           count(*) filter (where p.far >= k or p.link)::int as reached,
           count(*) filter (where p.far > k or p.link or (p.far = k and exists (
             select 1 from texts i where i.lead_id = p.lead_id and i.direction = 'in' and i.created_at > l.at
               -- an answer that came after a nudge belongs to the nudge, not to this point
               and not exists (select 1 from bot_drafts d where d.lead_id = p.lead_id and d.status = 'sent' and d.kind like 'followup%'
                               and d.sent_at > l.at and d.sent_at < i.created_at))))::int as answered,
           count(*) filter (where p.far = k and not p.link)::int as stopped,
           count(*) filter (where p.far = k and not p.link and p.opted)::int as optouts,
           (select left(o.body, 240) from ours o where o.st = k and (k > 1 or o.n = 1) order by o.created_at desc limit 1) as sample
    from generate_series(1, ${POINTS.length}::int) k cross join per p join last_at l on l.lead_id = p.lead_id
    group by k order by k`;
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
