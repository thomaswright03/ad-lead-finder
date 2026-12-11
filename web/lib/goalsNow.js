import { sql, today, TZ } from './db';
import { firstTextCap } from './firstCap';
import { PLAN } from './goalsPlan';
import { ensureSchema } from './schema';
import { testPhones } from './testNumbers';

// What really happened against the Goals page's targets (Thomas, 2026-12-11): leads texted in each
// week (a lead counts on the Phoenix day its first text went out, the same count the daily limit
// uses, test phones left out), new flyer clients (different customers with a paid order since the
// first week began) and the daily limit on first texts. Three small reads, kept for five minutes,
// so the page's own refresh every 30 seconds does not go back to the database each time.
const KEEP_MS = 5 * 60 * 1000;
/** @type {{ at: number, value: Awaited<ReturnType<typeof read>> } | null} */
let kept = null;

async function read() {
  await ensureSchema();
  const [tests, cap] = [await testPhones(), await firstTextCap()];
  const { weeks } = PLAN;
  const [first, last] = [weeks[0].from, weeks[weeks.length - 1].to];
  const day = sql`(asked_at at time zone ${TZ})::date`;
  const paidDay = sql`(coalesce((o.data->>'paidAt')::timestamptz, o.created_at) at time zone ${TZ})::date`;
  const [r] = await sql`
    select
      count(*) filter (where ${day} between ${weeks[0].from}::date and ${weeks[0].to}::date)::int as w0,
      count(*) filter (where ${day} between ${weeks[1].from}::date and ${weeks[1].to}::date)::int as w1,
      count(*) filter (where ${day} between ${weeks[2].from}::date and ${weeks[2].to}::date)::int as w2,
      count(*) filter (where ${day} between ${first}::date and ${last}::date)::int as total,
      (select count(distinct coalesce(nullif(right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10), ''), o.id::text))
         from orders o where o.status = 'paid' and ${paidDay} >= ${first}::date)::int as clients
    from text_consents
    where asked_at >= ${first}::date - 1 and not (phone = any(${tests.filter(Boolean)}))`;
  return { day: today(), texted: [r.w0, r.w1, r.w2], total: r.total, clients: r.clients, cap };
}

/** The real counts, or null when the database could not be read (the page then shows the targets alone). */
export async function goalsNow() {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.value;
  try {
    kept = { at: Date.now(), value: await read() };
    return kept.value;
  } catch (e) {
    console.error('Goals: real counts not read:', /** @type {Error} */ (e).message);
    return null;
  }
}
