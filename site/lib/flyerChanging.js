import { dbOn, sql, tables } from './db';

// "Change their flyer" in the calling app (web/lib/flyerEdit.js, Thomas 2026-12-16) changes a business's
// sample flyer in place, in about three minutes. An order bought from those samples delivers the sample as
// it is when the flyer run reads it, so while a change is being made the pay link opens no card page:
// they would pay for the flyer as it was.

/** A change counts as lost after this long (the same as STUCK_MINUTES in web/lib/flyerEdit.js). */
export const STUCK_MINUTES = 15;

/** True for an order that is delivered from the lead's sample flyers. @param {{ leadId?: unknown, samples?: unknown } | null | undefined} order */
export const fromSamples = (order) => Boolean(order) && Array.isArray(order?.samples) && order.samples.length > 0 && /^\d+$/.test(String(order?.leadId ?? ''));

/** True while one of this order's sample flyers is being changed: one small read. @param {{ leadId?: unknown, samples?: unknown }} order */
export async function flyerChanging(order) {
  if (!fromSamples(order) || !dbOn()) return false;
  await tables();
  const [busy] = await sql`select 1 from flyer_edits where lead_id = ${Number(order.leadId)} and status in ('waiting', 'making')
                           and asked_at > now() - make_interval(mins => ${STUCK_MINUTES}) limit 1`;
  return Boolean(busy);
}
