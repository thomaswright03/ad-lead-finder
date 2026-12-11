import { dbOn, sql } from './db';
import { PRICE_LIST } from './prices.js';
import { PROMO_PERCENT } from './site';
import { logged } from './log.js';

// The promo code given to businesses we contact (in texts and on calls). It is never shown on the
// site itself, so the prices on the site stay the real prices. Change it, or give it an end date,
// with the settings PROMO_CODE and PROMO_ENDS (a date like 2027-03-31) in Vercel. The same code
// is in web/lib/templates.js and leadfinder/textbot.py, which hand it out.
const PROMO_CODE = (process.env.PROMO_CODE || PRICE_LIST.promo.code).trim().toUpperCase();

/** { code, percent } when this is the code and it has not ended, otherwise null. */
function promoFor(typed, now = new Date()) {
  const code = String(typed || '')
    .trim()
    .toUpperCase();
  if (!code || code !== PROMO_CODE) return null;
  const ends = process.env.PROMO_ENDS;
  if (ends && now > new Date(`${ends}T23:59:59-07:00`)) return null;
  return { code, percent: PROMO_PERCENT };
}

/**
 * The same check, plus the personal codes of the people who work leads (set on the calling app's
 * Payouts page, table people). A personal code gives the same price as the general one; it only
 * marks whose sale it is. The same end date applies to both. Only partners' codes work: salespeople do
 * not get promo codes (Thomas, 2026-12-11).
 */
export async function promoForAnyone(typed, now = new Date()) {
  const general = promoFor(typed, now);
  if (general) return general;
  const code = String(typed || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(code) || !dbOn()) return null;
  const ends = process.env.PROMO_ENDS;
  if (ends && now > new Date(`${ends}T23:59:59-07:00`)) return null;
  // No people table yet means no personal codes.
  const [person] = await sql`select code from people where upper(code) = ${code} and active and access = 'partner' limit 1`.catch(logged('promo: database read', []));
  return person ? { code, percent: PROMO_PERCENT } : null;
}
