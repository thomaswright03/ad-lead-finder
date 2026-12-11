import { safe, sql, today, TZ } from './db';

/**
 * How many "I know them" first texts have gone out ("Is this COMPANY NAME?"), for the owner's
 * Profiles page (Thomas, 2026-12-11): today, the last 7 and 30 days, and ever. Only texts really
 * sent count, not ones still waiting for 8 AM. One small count per page load.
 * @returns {Promise<{ today: number, week: number, month: number, all: number }>}
 */
export async function knowThemCounts() {
  const t = today();
  const day = sql`(asked_at at time zone ${TZ})::date`;
  const [r = { today: 0, week: 0, month: 0, all: 0 }] = await safe(
    sql`select count(*) filter (where ${day} = ${t})::int as today,
               count(*) filter (where ${day} > ${t}::date - 7)::int as week,
               count(*) filter (where ${day} > ${t}::date - 30)::int as month,
               count(*)::int as all
        from text_consents where intro`,
    [],
  );
  return r;
}
