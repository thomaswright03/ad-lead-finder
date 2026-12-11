import { sql, TZ } from './db';
import { logged } from './log.js';
import { buildTimeline } from './timelineRules.js';

// Reads what lib/timelineRules.js turns into a lead's timeline. Only when a lead page is opened,
// and only that lead's rows (each table has an index on the lead), with texts and emails already
// counted per day in the database, so a long conversation costs a handful of rows, not hundreds.

/**
 * @param {{ id: number, phone?: string | null, found_at?: any, created_at?: any, page_id?: string | null, source?: string | null }} lead
 */
export async function timelineFor(lead) {
  const id = lead.id;
  const digits = String(lead.phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  const phone = digits.length === 10 ? digits : '-';
  const day = (/** @type {string} */ col) => sql`to_char(${sql(col)} at time zone ${TZ}, 'YYYY-MM-DD')`;
  const [activities, texts, emails, tags, touches, orders, [owner]] = await Promise.all([
    sql`select outcome, left(notes, 300) as notes, by, created_at from activities where lead_id = ${id} order by created_at limit 300`,
    sql`select ${day('created_at')} as day, min(created_at) as at, direction,
          case when direction = 'in' then '' when coalesce(sent_by, '') ~* '^bot' then 'Bot' else coalesce(nullif(sent_by, ''), 'App') end as sender,
          count(*)::int as n, count(*) filter (where body like '%/pay/%')::int as pay
        from texts where lead_id = ${id} or phone = ${phone}
        group by 1, 3, 4 order by 2 limit 300`,
    sql`select ${day('created_at')} as day, min(created_at) as at, direction,
          case when direction = 'in' then '' when coalesce(sent_by, '') ~* '^bot' then 'Bot' else coalesce(nullif(sent_by, ''), 'App') end as sender,
          count(*)::int as n
        from emails where lead_id = ${id} and (direction = 'in' or status not in ('draft', 'queued', 'dismissed'))
        group by 1, 3, 4 order by 2 limit 300`,
    sql`select tag, added_by, created_at from lead_tags where lead_id = ${id}`,
    sql`select person, kind, at from lead_touches where lead_id = ${id} and kind in ('import', 'given', 'released', 'takeover') order by at`,
    sql`select o.id, o.number, o.created_at, o.status, o.sent_at, coalesce((o.data->>'paidAt')::timestamptz, o.created_at) as paid_at,
          o.data->>'package' as package, (o.data->>'price')::float as price, o.data->>'source' as source, o.data->>'takenBy' as taken_by
        from orders o where o.data->>'leadId' = ${String(id)}
          or (${phone} <> '-' and right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = ${phone})
        order by o.created_at limit 50`,
    sql`select name from leaders where key = 'owner'`.catch(() => []),
  ]);
  const importer = touches.find((/** @type {any} */ t) => t.kind === 'import')?.person || null;
  return buildTimeline({
    lead,
    importer,
    owner: owner?.name || null,
    activities: /** @type {any} */ (activities),
    texts: /** @type {any} */ (texts),
    emails: /** @type {any} */ (emails),
    tags: /** @type {any} */ (tags),
    touches: /** @type {any} */ (touches.filter((/** @type {any} */ t) => t.kind !== 'import')),
    orders: /** @type {any} */ (orders),
  });
}

/** The timeline, or an empty one when the database does not answer (the page still opens). */
export const safeTimeline = (/** @type {Parameters<typeof timelineFor>[0]} */ lead) => timelineFor(lead).catch(logged('lead timeline', []));
