import { PROMO_PERCENT } from './site';

// The promo code given to businesses we contact (in texts and on calls). It is never shown on the
// site itself, so the prices on the site stay the real prices. Change it, or give it an end date,
// with the settings PROMO_CODE and PROMO_ENDS (a date like 2027-03-31) in Vercel. The same code
// is in web/lib/templates.js and leadfinder/textbot.py, which hand it out.
export const PROMO_CODE = (process.env.PROMO_CODE || 'FLYER40').trim().toUpperCase();

/** { code, percent } when this is the code and it has not ended, otherwise null. */
export function promoFor(typed, now = new Date()) {
  const code = String(typed || '').trim().toUpperCase();
  if (!code || code !== PROMO_CODE) return null;
  const ends = process.env.PROMO_ENDS;
  if (ends && now > new Date(`${ends}T23:59:59-07:00`)) return null;
  return { code, percent: PROMO_PERCENT };
}
