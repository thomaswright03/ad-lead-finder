import { sql, TZ, today } from './db';
import { ensureSchema } from './schema';

// Results: from a lead found to money in the bank, for today, 7 and 30 days, straight from the
// leads, texts, tags and orders tables. Each number has a list of the records behind it.
export const WINDOWS = [
  [1, 'Today'],
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [365, 'Last 12 months'],
];
export const STEPS = [
  ['found', 'Leads found'],
  ['contacted', 'Contacted (call or text)'],
  ['yes', 'Said yes to texts'],
  ['replied', 'Replied to a text'],
  ['ordered', 'Ordered'],
  ['paid', 'Paid'],
];

const since = (days) => sql`(${today()}::date - ${days - 1}::int)`;
const local = (col) => sql`(${sql(col)} at time zone ${TZ})::date`;
const paidAt = sql`coalesce((data->>'paidAt')::timestamptz, created_at)`;

/** The lead or order ids behind one number. */
function query(what, days) {
  const from = since(days);
  switch (what) {
    case 'found':
      return sql`select id from leads where ${local('found_at')} >= ${from}`;
    case 'contacted':
      return sql`
      select distinct lead_id as id from activities where outcome <> 'note' and ${local('created_at')} >= ${from}
      union select distinct lead_id from texts where direction = 'out' and lead_id is not null and ${local('created_at')} >= ${from}`;
    case 'yes':
      return sql`select lead_id as id from lead_tags where tag = 'ai-outreach-eligible' and ${local('created_at')} >= ${from}`;
    case 'replied':
      return sql`select lead_id as id from funnel_events where event = 'responded' and (at at time zone ${TZ})::date >= ${from}`;
    case 'ordered':
      return sql`select id from orders where ${local('created_at')} >= ${from}`;
    case 'paid':
      return sql`select id from orders where status = 'paid' and (${paidAt} at time zone ${TZ})::date >= ${from}`;
    default:
      return null;
  }
}

/** { found, contacted, yes, replied, ordered, paid, revenue } for the last `days` days. */
export async function funnelFor(days) {
  await ensureSchema();
  const out = {};
  for (const [what] of STEPS) {
    const [{ n }] = await sql`select count(*)::int as n from (${query(what, days)}) x`;
    out[what] = n;
  }
  const [{ revenue }] = await sql`select coalesce(sum((data->>'price')::numeric), 0)::float as revenue from orders
                                  where id in (${query('paid', days)})`;
  out.revenue = revenue;
  return out;
}

/** The records behind one number: leads, or orders for "ordered" and "paid". */
export async function listFor(what, days) {
  await ensureSchema();
  const q = query(what, days);
  if (!q) return { kind: 'none', rows: [] };
  if (what === 'ordered' || what === 'paid') {
    const rows = await sql`
      select o.id, o.status, o.created_at, coalesce((o.data->>'paidAt')::timestamptz, o.created_at) as paid_at,
             o.data->>'business' as business, o.data->>'package' as package,
             (o.data->>'price')::float as price, o.data->>'source' as source,
             (select l.id from leads l where l.id::text = o.data->>'leadId'
                or (length(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g')) >= 10
                    and right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10) = right(regexp_replace(o.data->>'phone', '\\D', '', 'g'), 10))
              order by l.id limit 1) as lead_id
      from orders o where o.id in (${q}) order by o.created_at desc limit 300`;
    return { kind: 'orders', rows };
  }
  const rows = await sql`select id, business, city, phone, status, found_at from leads where id in (${q}) order by found_at desc limit 300`;
  return { kind: 'leads', rows };
}

/** "45%" of the step before, or "–" when there was nothing before. */
export const rate = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
