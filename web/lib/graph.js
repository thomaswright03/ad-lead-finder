import { CALLS } from './callStats';
import { sql, today, TZ } from './db';
import { nameKey } from './payoutRules';
import { ensureSchema } from './schema';

// The days behind the calls-and-sales graph on My profile: ONE grouped read per page load, a few
// bytes per day that had a call or a sale (Neon free plan, Thomas 2026-12-10: no polling, no
// re-reads). Switching Day / Week / Month / Year happens in the browser (lib/graphRules.js).
//  name: a person's name: their calls (every Answered / Didn't Answer button they pressed, as on
//        Results) and the sales credited to them (Payouts: whoever owned the lead when it was paid).
//  null: everyone, for the owner's own Profiles page: every call and every paid order.
// Also the whole company, for the dashed company-average lines: each person's calls per day, and
// the company's paid orders per day. All of it in the same one read.
/**
 * @param {string | null} name
 * @returns {Promise<{ today: string, days: { d: string, calls: number, sales: number }[], team: { d: string, who: string | null, calls: number, sales: number }[] }>}
 */
export async function graphDays(name) {
  await ensureSchema();
  const who = name == null ? null : nameKey(name);
  const rows = await sql`
    with calls as (
      select (created_at at time zone ${TZ})::date as d, regexp_replace(lower(btrim(by)), '\\s+', ' ', 'g') as who from activities
       where outcome in ${sql(CALLS)} and coalesce(btrim(by), '') <> ''
    ), shop as (
      select ((data->>'paidAt')::timestamptz at time zone ${TZ})::date as d from orders
       where status = 'paid' and data->>'paidAt' is not null and coalesce(data->>'business', '') not ilike 'TEST ORDER%'
    )
    select 'me' as kind, d::text as d, null as who, sum(c)::int as calls, sum(s)::int as sales from (
      select d, 1 as c, 0 as s from calls where ${who}::text is null or who = ${who}
      union all
      select (paid_at at time zone ${TZ})::date, 0, 1 from payouts where ${who}::text is not null and person = ${who} and removed_at is null
      union all
      select d, 0, 1 from shop where ${who}::text is null
    ) x group by d
    union all
    select 'team', d::text, who, count(*)::int, 0 from calls group by d, who
    union all
    select 'team', d::text, null, 0, count(*)::int from shop group by d`;
  const out = /** @type {{ today: string, days: any[], team: any[] }} */ ({ today: today(), days: [], team: [] });
  for (const r of rows) {
    if (r.kind === 'me') out.days.push({ d: r.d, calls: r.calls, sales: r.sales });
    else out.team.push({ d: r.d, who: r.who, calls: r.calls, sales: r.sales });
  }
  out.days.sort((a, b) => (a.d < b.d ? -1 : 1));
  return out;
}
