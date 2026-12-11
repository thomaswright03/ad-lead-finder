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
/** @param {string | null} name @returns {Promise<{ today: string, days: { d: string, calls: number, sales: number }[] }>} */
export async function graphDays(name) {
  await ensureSchema();
  const who = name == null ? null : nameKey(name);
  const rows = await sql`
    select d::text as d, sum(c)::int as calls, sum(s)::int as sales from (
      select (created_at at time zone ${TZ})::date as d, 1 as c, 0 as s from activities
       where outcome in ${sql(CALLS)} and (${who}::text is null or regexp_replace(lower(btrim(by)), '\\s+', ' ', 'g') = ${who})
      union all
      select (paid_at at time zone ${TZ})::date, 0, 1 from payouts
       where ${who}::text is not null and person = ${who} and removed_at is null
      union all
      select ((data->>'paidAt')::timestamptz at time zone ${TZ})::date, 0, 1 from orders
       where ${who}::text is null and status = 'paid' and data->>'paidAt' is not null
         and coalesce(data->>'business', '') not ilike 'TEST ORDER%'
    ) x group by d order by d`;
  return { today: today(), days: rows.map((/** @type {any} */ r) => ({ d: r.d, calls: r.calls, sales: r.sales })) };
}
