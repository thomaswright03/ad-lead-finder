import { sql } from './db';
import { ensureSchema } from './schema';

// The real counts behind the Bottleneck page's "use your real numbers" buttons: one small query,
// run only when a button is tapped (never on page load and never on a timer), so the page still
// costs nothing on the database until someone asks.

/**
 * Counts for the last `span` days: leads found that can be called, "I know them" first texts sent,
 * paid orders and what they paid before tax, and the paid orders from a business that ever got an
 * "I know them" text. `days` is how long ago the first lead was found, when that is
 * shorter than the span.
 * @param {number} span
 */
export async function countsFor(span) {
  await ensureSchema();
  const since = sql`now() - make_interval(days => ${span})`;
  const paidAt = sql`coalesce((o.data->>'paidAt')::timestamptz, o.created_at)`;
  const [r] = await sql`
    select
      (select count(*) from leads where kind = 'call' and found_at >= ${since})::int as leads,
      (select count(*) from text_consents where intro and asked_at >= ${since})::int as intros,
      (select count(*) from orders o where o.status = 'paid' and ${paidAt} >= ${since})::int as paid,
      (select coalesce(sum((o.data->>'price')::numeric), 0) from orders o where o.status = 'paid' and ${paidAt} >= ${since})::float as revenue,
      (select count(*) from orders o where o.status = 'paid' and ${paidAt} >= ${since}
         and exists (select 1 from text_consents c where c.intro
                     and (c.lead_id::text = o.data->>'leadId' or c.phone = right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10))))::int as intro_sales,
      (select ceil(extract(epoch from now() - min(found_at)) / 86400) from leads)::int as age`;
  return { span, days: r.age || span, leads: r.leads, intros: r.intros, introSales: r.intro_sales, paid: r.paid, revenue: r.revenue };
}
