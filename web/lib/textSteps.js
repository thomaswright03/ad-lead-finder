import { sql, today, TZ } from './db';
import { ensureSchema } from './schema';
import { EXAMPLES_AT, POINTS, shapeSteps, WARM_AT } from './textStepsRules';

// "Where text conversations stop" on Results (Thomas, 2026-12-11): for the leads whose first text
// from us went out in the period, how far each conversation got. The points are the things the bot
// asks in every conversation (lib/textStepsRules.js POINTS); a lead is at the furthest point any of
// our texts to it reached, nudges left out (a nudge is a sent bot draft of kind followup1 or
// followup2 with the same words). Two reads, kept for five minutes per period, so the page's refresh
// every 30 seconds does not repeat them.
const KEEP_MS = 5 * 60 * 1000;
/** @type {Map<number, { at: number, value: ReturnType<typeof shapeSteps> & { since: string } }>} */
const kept = new Map();

// The owner's Reset (Thomas, 2026-12-11, PIN): the funnel then counts only leads first texted after it,
// so a new script starts from zero. Kept in bot_settings; nothing is deleted.
export const RESET_KEY = 'text_funnel_reset_at';

/** When the owner last reset the funnel, or null. */
export async function funnelResetAt() {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${RESET_KEY}`;
  const at = row ? new Date(row.value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/**
 * Starts the funnel over from now (the PIN is checked by the caller, lib/actions.js). First the funnel
 * as it stood since the last reset is saved to the bottleneck history (Thomas, 2026-12-11), without
 * the quoted messages, so it stays small.
 * @param {string} by @param {Date} [now]
 */
export async function resetFunnel(by, now = new Date()) {
  await ensureSchema();
  const since = await funnelResetAt();
  const was = await read(3650, since);
  const data = {
    texted: was.texted,
    worst: was.worst,
    pay: was.pay,
    rows: was.rows.map(({ key, label, reached, answered, stopped, optouts }) => ({ key, label, reached, answered, stopped, optouts })),
  };
  await sql.begin(async (/** @type {any} */ tx) => {
    await tx`insert into text_funnel_history (from_at, to_at, data, by_name) values (${since}, ${now}, ${tx.json(data)}, ${by})`;
    await tx`insert into bot_settings (key, value) values (${RESET_KEY}, ${now.toISOString()}) on conflict (key) do update set value = excluded.value`;
  });
  kept.clear();
  history = null;
}

/** @type {{ at: number, value: any[] } | null} */
let history = null;
/** The saved funnels, newest first (the last 12), kept five minutes like the funnel itself. */
export async function funnelHistory() {
  try {
    // Same rule as the funnel: a copy kept from before the latest reset is not used.
    const since = (await funnelResetAt())?.getTime() || 0;
    const newest = history?.value[0] ? new Date(history.value[0].to_at).getTime() : 0;
    if (history && Date.now() - history.at < KEEP_MS && newest === since) return history.value;
    await ensureSchema();
    const value = await sql`select id, from_at, to_at, data, by_name from text_funnel_history order by to_at desc limit 12`;
    history = { at: Date.now(), value: [...value] };
    return history.value;
  } catch (e) {
    console.error('Bottleneck history not read:', /** @type {Error} */ (e).message);
    return [];
  }
}

/** @param {number} days @param {Date | null} since */
async function read(days, since) {
  await ensureSchema();
  const from = sql`(${today()}::date - ${days - 1}::int)`;
  const firsts = sql`
    select lead_id from texts where direction = 'out' and lead_id is not null
    group by lead_id having (min(created_at) at time zone ${TZ})::date >= ${from}
      and min(created_at) >= ${since || new Date(0)}`;
  // Each text's point: the highest point whose words it has (the same as pointOf), else the examples
  // for a text that carried pictures, else the first text.
  const patterns = POINTS.map((p) => p.match);
  const steps = await sql`
    with firsts as (${firsts}),
    ours as (
      select x.lead_id, x.body, x.created_at, row_number() over (partition by x.lead_id order by x.created_at, x.id) as n,
             coalesce((select max(r.i) from unnest(${patterns}::text[]) with ordinality as r(p, i) where r.i > 1 and x.body ~* r.p),
                      case when jsonb_typeof(x.pictures) = 'array' and jsonb_array_length(x.pictures) > 0 then ${EXAMPLES_AT}::int else 1 end) as st
      from texts x join firsts f on f.lead_id = x.lead_id
      where x.direction = 'out'
        and not exists (select 1 from bot_drafts d where d.lead_id = x.lead_id and d.status = 'sent' and d.kind like 'followup%' and d.body = x.body)),
    per as (
      select o.lead_id, max(o.st) as far, bool_or(o.st = any(${WARM_AT}::int[])) as warm,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-order-link-sent') as link,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-opted-out') as opted
      from ours o group by o.lead_id),
    -- the newest text of the point each lead stopped at, to see whether they answered it
    last_at as (select o.lead_id, max(o.created_at) as at from ours o join per p on p.lead_id = o.lead_id and p.far = o.st group by o.lead_id)
    select k::int as step,
           -- a warm-up point counts only the leads that got the warm-up ("I know them", 2026-12-12)
           count(*) filter (where (p.far >= k or p.link) and (p.warm or not k = any(${WARM_AT}::int[])))::int as reached,
           count(*) filter (where (p.warm or not k = any(${WARM_AT}::int[])) and (p.far > k or p.link or (p.far = k and exists (
             select 1 from texts i where i.lead_id = p.lead_id and i.direction = 'in' and i.created_at > l.at
               -- an answer that came after a nudge belongs to the nudge, not to this point
               and not exists (select 1 from bot_drafts d where d.lead_id = p.lead_id and d.status = 'sent' and d.kind like 'followup%'
                               and d.sent_at > l.at and d.sent_at < i.created_at)))))::int as answered,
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
  return { ...shapeSteps({ texted: totals.texted, links: totals.links, paid: totals.paid, steps: /** @type {any} */ (steps), nudges }), since: since ? since.toISOString() : '' };
}

/** The section's numbers for the last `days` days, or null when they could not be read. @param {number} days */
export async function textSteps(days) {
  try {
    // The reset time is read every time (one tiny row), so a Reset shows at once on every server: a
    // copy kept from before it, here or on another server, is never used (Thomas, 2026-12-11 6:28 PM:
    // no old conversations bleeding in).
    const since = await funnelResetAt();
    const had = kept.get(days);
    if (had && Date.now() - had.at < KEEP_MS && had.value.since === (since ? since.toISOString() : '')) return had.value;
    const value = await read(days, since);
    kept.set(days, { at: Date.now(), value });
    return value;
  } catch (e) {
    console.error('Where text conversations stop not counted:', /** @type {Error} */ (e).message);
    return null;
  }
}
