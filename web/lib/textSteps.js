import { sql, today, TZ } from './db';
import { ensureSchema } from './schema';
import { campaignOf, examplesAt, shapeSteps, warmAt } from './textStepsRules';

// "Where text conversations stop" on Results (Thomas, 2026-12-11): for the leads whose first text
// from us went out in the period, how far each conversation got. The points are the things the bot
// asks in every conversation (lib/textStepsRules.js POINTS); a lead is at the furthest point any of
// our texts to it reached, nudges left out (a nudge is a sent bot draft of kind followup1 or
// followup2 with the same words). Two reads, kept for five minutes per period, so the page's refresh
// every 30 seconds does not repeat them.
// Each text campaign (Thomas, 2026-12-12: the usual "Is this COMPANY?" and the Facebook ad one) has its
// own funnel, its own Reset and its own Bottleneck history. `campaign` is a key of CAMPAIGNS; the usual
// one, 'warm', keeps the settings key and history rows it had before campaigns existed.
const KEEP_MS = 5 * 60 * 1000;
/** @type {Map<string, { at: number, value: ReturnType<typeof shapeSteps> & { since: string } }>} */
const kept = new Map();
/** Who got to each stretch (pointPeople), by period, stretch and reset. @type {Map<string, { at: number, value: any }>} */
const peopleKept = new Map();

// The owner's Reset (Thomas, 2026-12-11, PIN): the funnel then counts only leads first texted after it,
// so a new script starts from zero. Kept in bot_settings; nothing is deleted.
export const RESET_KEY = 'text_funnel_reset_at';
/** The settings key of a campaign's last Reset. @param {string} campaign */
const resetKey = (campaign) => (campaignOf(campaign).key === 'warm' ? RESET_KEY : `${RESET_KEY}:${campaignOf(campaign).key}`);

/** When the owner last reset a campaign's funnel, or null. @param {string} [campaign] */
export async function funnelResetAt(campaign = 'warm') {
  await ensureSchema();
  const [row] = await sql`select value from bot_settings where key = ${resetKey(campaign)}`;
  const at = row ? new Date(row.value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/**
 * Starts the funnel over from now (the PIN is checked by the caller, lib/actions.js). First the funnel
 * as it stood since the last reset is saved to the bottleneck history (Thomas, 2026-12-11), without
 * the quoted messages, so it stays small.
 * @param {string} by @param {Date} [now] @param {string} [campaign]
 */
export async function resetFunnel(by, now = new Date(), campaign = 'warm') {
  await ensureSchema();
  const c = campaignOf(campaign).key;
  const since = await funnelResetAt(c);
  const was = await read(3650, since, null, c);
  const data = {
    texted: was.texted,
    worst: was.worst,
    pay: was.pay,
    rows: was.rows.map(({ key, label, reached, answered, stopped, optouts }) => ({ key, label, reached, answered, stopped, optouts })),
  };
  await sql.begin(async (/** @type {any} */ tx) => {
    await tx`insert into text_funnel_history (from_at, to_at, data, by_name, campaign)
             values (${since}, ${now}, ${tx.json(data)}, ${by}, ${c === 'warm' ? null : c})`;
    await tx`insert into bot_settings (key, value) values (${resetKey(c)}, ${now.toISOString()}) on conflict (key) do update set value = excluded.value`;
  });
  kept.clear();
  peopleKept.clear();
  histories.clear();
}

/** @type {Map<string, { at: number, value: any[] }>} */
const histories = new Map();
/** A campaign's saved funnels, newest first (the last 12), kept five minutes like the funnel itself. @param {string} [campaign] */
export async function funnelHistory(campaign = 'warm') {
  try {
    const c = campaignOf(campaign).key;
    // Same rule as the funnel: a copy kept from before the latest reset is not used.
    const since = (await funnelResetAt(c))?.getTime() || 0;
    const history = histories.get(c);
    const newest = history?.value[0] ? new Date(history.value[0].to_at).getTime() : 0;
    if (history && Date.now() - history.at < KEEP_MS && newest === since) return history.value;
    await ensureSchema();
    const value = await sql`select id, from_at, to_at, data, by_name from text_funnel_history
                            where coalesce(campaign, 'warm') = ${c} order by to_at desc limit 12`;
    histories.set(c, { at: Date.now(), value: [...value] });
    return [...value];
  } catch (e) {
    console.error('Bottleneck history not read:', /** @type {Error} */ (e).message);
    return [];
  }
}

/**
 * The leads first texted in the period, and for each how far its conversation got: `per` (lead_id,
 * far = furthest point, warm, link, opted) and `last_at` (when the newest text of its furthest point
 * went). Shared by the funnel's counts and by the list of who got to a point (pointPeople), so the two
 * always agree. A past period (Bottleneck history, Thomas 2026-12-12) also has an end: leads first
 * texted before `until`, still followed as their conversations go on.
 * Only the leads of one campaign (leads.campaign: null is the usual one).
 * @param {number} days @param {Date | null} since @param {Date | null} [until] @param {string} [campaign]
 */
function conversations(days, since, until = null, campaign = 'warm') {
  const c = campaignOf(campaign);
  const from = sql`(${today()}::date - ${days - 1}::int)`;
  const mine = c.key === 'warm' ? sql`coalesce(ld.campaign, '') not in ('fbad', 'fbad2', 'fbad3', 'fbad5', 'fbad6')` : sql`ld.campaign = ${c.key}`;
  const firsts = sql`
    select t.lead_id from texts t join leads ld on ld.id = t.lead_id where t.direction = 'out' and ${mine}
    group by t.lead_id having (min(t.created_at) at time zone ${TZ})::date >= ${from}
      and min(t.created_at) >= ${since || new Date(0)}
      ${until ? sql`and min(t.created_at) < ${until}` : sql``}`;
  // Each text's point: the highest point whose words it has (the same as pointOf), else the examples
  // for a text that carried pictures, else the first text.
  const patterns = c.points.map((p) => p.match);
  const ex = examplesAt(c.points);
  const warm = warmAt(c.points);
  const ctes = sql`
    firsts as (${firsts}),
    ours as (
      select x.lead_id, x.body, x.created_at, row_number() over (partition by x.lead_id order by x.created_at, x.id) as n,
             coalesce((select max(r.i) from unnest(${patterns}::text[]) with ordinality as r(p, i) where r.i > 1 and x.body ~* r.p),
                      -- our examples went with it (the picture of their own ad on text 1 of the Facebook ad campaign is not one)
                      case when jsonb_typeof(x.pictures) = 'array' and jsonb_array_length(x.pictures) > 0
                                and x.pictures::text !~ '/api/adpic/' then ${ex}::int else 1 end) as st
      from texts x join firsts f on f.lead_id = x.lead_id
      where x.direction = 'out'
        and not exists (select 1 from bot_drafts d where d.lead_id = x.lead_id and d.status = 'sent' and d.kind like 'followup%' and d.body = x.body)),
    per as (
      select o.lead_id, max(o.st) as far, bool_or(o.st = any(${warm}::int[])) as warm,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-order-link-sent') as link,
             exists (select 1 from lead_tags g where g.lead_id = o.lead_id and g.tag = 'ai-opted-out') as opted
      from ours o group by o.lead_id),
    -- the newest text of the point each lead stopped at, to see whether they answered it
    last_at as (select o.lead_id, max(o.created_at) as at from ours o join per p on p.lead_id = o.lead_id and p.far = o.st group by o.lead_id)`;
  return { firsts, ctes, warm, points: c.points };
}

// Whether lead p (with last_at l) got to point k, and whether it answered there. One place, used by the
// counts and by the list. `k` is a column or a number.
/** @param {any} k @param {number[]} warm the campaign's warm-up points */
const reachedAt = (k, warm) => sql`(p.far >= ${k} or p.link) and (p.warm or not ${k} = any(${warm}::int[]))`;
/** @param {any} k @param {number[]} warm */
const answeredAt = (k, warm) => sql`(p.warm or not ${k} = any(${warm}::int[])) and (p.far > ${k} or p.link or (p.far = ${k} and exists (
             select 1 from texts i where i.lead_id = p.lead_id and i.direction = 'in' and i.created_at > l.at
               -- an answer that came after a nudge belongs to the nudge, not to this point
               and not exists (select 1 from bot_drafts d where d.lead_id = p.lead_id and d.status = 'sent' and d.kind like 'followup%'
                               and d.sent_at > l.at and d.sent_at < i.created_at))))`;

/** @param {number} days @param {Date | null} since @param {Date | null} [until] @param {string} [campaign] */
async function read(days, since, until = null, campaign = 'warm') {
  await ensureSchema();
  const { firsts, ctes, warm, points } = conversations(days, since, until, campaign);
  const k = sql`k`;
  const steps = await sql`
    with ${ctes}
    select k::int as step,
           -- a warm-up point counts only the leads that got the warm-up ("I know them", 2026-12-12)
           count(*) filter (where ${reachedAt(k, warm)})::int as reached,
           count(*) filter (where ${answeredAt(k, warm)})::int as answered,
           count(*) filter (where p.far = k and not p.link)::int as stopped,
           count(*) filter (where p.far = k and not p.link and p.opted)::int as optouts,
           -- the latest text at the point; one that carried the made-up examples (no longer sent, 2026-12-16) only when there is no other
           (select left(o.body, 240) from ours o where o.st = k and (k > 1 or o.n = 1)
             order by (o.body ilike '%made for other businesses%' or o.body ilike '%hice para otros negocios%'), o.created_at desc limit 1) as sample
    from generate_series(1, ${points.length}::int) k cross join per p join last_at l on l.lead_id = p.lead_id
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
  return {
    ...shapeSteps({ texted: totals.texted, links: totals.links, paid: totals.paid, steps: /** @type {any} */ (steps), nudges }, points),
    since: since ? since.toISOString() : '',
    campaign: campaignOf(campaign).key,
  };
}

/** A campaign's numbers for the last `days` days, or null when they could not be read. @param {number} days @param {string} [campaign] */
export async function textSteps(days, campaign = 'warm') {
  try {
    const c = campaignOf(campaign).key;
    // The reset time is read every time (one tiny row), so a Reset shows at once on every server: a
    // copy kept from before it, here or on another server, is never used (Thomas, 2026-12-11 6:28 PM:
    // no old conversations bleeding in).
    const since = await funnelResetAt(c);
    const id = `${c}:${days}`;
    const had = kept.get(id);
    if (had && Date.now() - had.at < KEEP_MS && had.value.since === (since ? since.toISOString() : '')) return had.value;
    const value = await read(days, since, null, c);
    kept.set(id, { at: Date.now(), value });
    return value;
  } catch (e) {
    console.error('Where text conversations stop not counted:', /** @type {Error} */ (e).message);
    return null;
  }
}

/** The most leads one list shows. */
export const PEOPLE_MAX = 200;

/**
 * Who got to one stretch of the funnel (Thomas, 2026-12-12: click a part of the bottleneck to see each
 * person who went through it). Read only when the owner or a partner opens that stretch, never on the
 * page load and never on a timer: a few small columns, at most PEOPLE_MAX leads, kept five minutes so
 * opening it again costs nothing (the Neon free plan's data transfer, 2026-12-10).
 * `key` is a point of POINTS, 'link' (got the pay link) or 'paid'.
 * With `period` (a Bottleneck history id), the leads first texted in that past period instead, of
 * that period's campaign; otherwise of `campaign`.
 * @param {string} key @param {number} days @param {number | null} [period] @param {string} [campaign]
 * @returns {Promise<{ total: number, people: { id: number, ref: string, business: string, phone: string, how: string, at: string }[] } | null>}
 */
export async function pointPeople(key, days, period = null, campaign = 'warm') {
  const past = period ? await pastPeriod(period) : null;
  if (period && !past) return null;
  const c = campaignOf(past ? past.campaign || 'warm' : campaign);
  const at = c.points.findIndex((p) => p.key === key) + 1;
  if (!at && key !== 'link' && key !== 'paid') return null;
  const since = past ? past.from_at : await funnelResetAt(c.key);
  const until = past ? past.to_at : null;
  if (past) days = 3650;
  const id = `${c.key}:${period || ''}:${days}:${key}:${since ? since.toISOString() : ''}`;
  const had = peopleKept.get(id);
  if (had && Date.now() - had.at < KEEP_MS) return had.value;
  await ensureSchema();
  const { firsts, ctes, warm } = conversations(days, since, until, c.key);
  // The number each conversation is under (what /texts?c= opens) and the newest text either way.
  const cols = sql`ld.ref, ld.business,
           (select t.phone from texts t where t.lead_id = ld.id order by t.created_at desc limit 1) as phone,
           (select max(t.created_at) from texts t where t.lead_id = ld.id) as last,
           count(*) over ()::int as total`;
  const n = sql`${at}::int`;
  // A point: everyone counted there, the ones who stopped there first. How each one stands: dropped
  // (no answer yet), answered (answered, then the bot had not gone further), stop (said stop there),
  // on (went further).
  const rows = at
    ? await sql`
      with ${ctes}
      select p.lead_id::int as id, ${cols},
             case when p.far = ${n} and not p.link and p.opted then 'stop'
                  when p.far = ${n} and not p.link and ${answeredAt(n, warm)} then 'answered'
                  when p.far = ${n} and not p.link then 'dropped'
                  else 'on' end as how
      from per p join last_at l on l.lead_id = p.lead_id join leads ld on ld.id = p.lead_id
      where ${reachedAt(n, warm)}
      order by (p.far = ${n} and not p.link) desc, last desc nulls last
      limit ${PEOPLE_MAX}`
    : // The pay link and Paid: the same tags the funnel counts.
      await sql`
      with firsts as (${firsts})
      select ld.id::int as id, ${cols},
             case when exists (select 1 from lead_tags g where g.lead_id = ld.id and g.tag = 'ai-order-placed') then 'paid' else 'waiting' end as how
      from leads ld join firsts f on f.lead_id = ld.id
      where exists (select 1 from lead_tags g where g.lead_id = ld.id and g.tag = ${key === 'paid' ? 'ai-order-placed' : 'ai-order-link-sent'})
      order by exists (select 1 from lead_tags g where g.lead_id = ld.id and g.tag = 'ai-order-placed'), last desc nulls last
      limit ${PEOPLE_MAX}`;
  const value = {
    total: rows[0]?.total || 0,
    people: rows.map((/** @type {any} */ r) => ({
      id: r.id,
      ref: r.ref || '',
      business: r.business || 'Unnamed business',
      phone: r.phone || '',
      how: r.how,
      at: r.last ? new Date(r.last).toISOString() : '',
    })),
  };
  if (peopleKept.size > 60) peopleKept.clear();
  peopleKept.set(id, { at: Date.now(), value });
  return value;
}

/** One saved period of the Bottleneck history: when it started and ended. @param {number} id */
async function pastPeriod(id) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  await ensureSchema();
  const [row] = await sql`select id, from_at, to_at, data, by_name, campaign from text_funnel_history where id = ${id}`;
  return row ? { ...row, from_at: row.from_at ? new Date(row.from_at) : null, to_at: new Date(row.to_at) } : null;
}

/** @type {Map<number, { at: number, value: any }>} */
const pastKept = new Map();
/**
 * A past period of the Bottleneck history, still running (Thomas, 2026-12-12): the leads first texted
 * between that period's start and its Reset, counted as far as their conversations have got today, not
 * frozen at the Reset. Read only when the owner or a partner opens that period, and kept five minutes.
 * `saved` is the funnel as it stood at the Reset, for comparison. Null when there is no such period.
 * @param {number} id
 */
export async function pastFunnel(id) {
  const had = pastKept.get(id);
  if (had && Date.now() - had.at < KEEP_MS) return had.value;
  const past = await pastPeriod(id);
  if (!past) return null;
  const talk = await read(3650, past.from_at, past.to_at, past.campaign || 'warm');
  const value = {
    campaign: campaignOf(past.campaign || 'warm').label,
    id: past.id,
    from_at: past.from_at ? past.from_at.toISOString() : '',
    to_at: past.to_at.toISOString(),
    by_name: past.by_name || '',
    saved: past.data,
    talk,
  };
  if (pastKept.size > 30) pastKept.clear();
  pastKept.set(id, { at: Date.now(), value });
  return value;
}
