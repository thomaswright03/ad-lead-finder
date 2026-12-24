import { PRICE_LIST } from './prices.js';

// Everything a customer sees about the offer lives here, so prices and promises change in one place.
export const BUSINESS = 'Wright AI Solutions';
// Who the customer is dealing with, as shown in the terms, the privacy policy and the footer.
export const LEGAL_NAME = 'Wright AI Solutions LLC';
export const ADDRESS = '28 E 14 Street, Tempe, AZ 85281';
export const CONTACT_EMAIL = 'admin@wright-ai-solutions.com';
// The business phone number printed on the terms and on each order agreement.
export const BUSINESS_PHONE = '(623) 263-2526';
// Change this date whenever the terms or the privacy policy change: it is saved with each order
// as the version the customer agreed to.
export const TERMS_VERSION = '2026-12-24';

// Prices come from the one price list, prices.json at the top of the repository (copied into
// lib/prices.js): "full" is what anyone who finds the site pays; "promo" is the price with the promo
// code (lib/promo.js), which only businesses we reach out to get. Both are written out in the list,
// never worked out from a percentage. No crossed-out prices: a "was" price is only shown once the
// service has really sold at it.
export const PROMO_PERCENT = PRICE_LIST.promo.percent;
/** @param {string} id */
const listed = (id) => {
  const found = PRICE_LIST.packages.find((p) => p.id === id);
  if (!found) throw new Error(`prices.json has no package "${id}"`);
  return found;
};

// Each tier sells as 1 flyer or a 3-pack. Animated is the only one sold since Dec 17 (Thomas: "we don't sell
// those anymore" about Quality); a Quality order placed before keeps working (RETIRED below).
export const TIERS = [
  {
    id: 'animated',
    name: 'Animated',
    single: listed('animated').full,
    pack: listed('animated-3').full,
    popular: true,
    blurb:
      'Rebuilt around the problem your customer feels, your price and one real deal, with motion picked to fit it, like the headline slamming in or the price stamping down, to stop the scroll in Reels and Stories.',
    includes: ['Custom 9:16 flyer', 'Short looping animation (video file)', 'Still version included', 'Caption with hashtags'],
  },
];

// Orderable packages: "animated" is 1 flyer, "animated-3" is the 3-pack.
// price is the full price, promoPrice the price with a promo code.
export const PACKAGES = TIERS.flatMap((t) => [
  { id: t.id, tier: t.id, qty: 1, name: listed(t.id).name, price: listed(t.id).full, promoPrice: listed(t.id).promo },
  { id: `${t.id}-3`, tier: t.id, qty: 3, name: listed(`${t.id}-3`).name, price: listed(`${t.id}-3`).full, promoPrice: listed(`${t.id}-3`).promo },
]);

// Tempe sales tax (prices.json "tax"), added on top at Stripe checkout. Every price on the site is
// before tax; the order keeps `price` as the flyer price (commission and "money taken in" use it)
// and the tax beside it. Stripe works the tax out with its own tax rate (lib/stripe.js); taxOn is
// the same sum in cents, for showing it before they pay.
export const TAX = PRICE_LIST.tax;
export const TAX_WORDS = `${TAX.percent}% ${TAX.name}`;
/**
 * A dollar price as whole cents, taken from its two-decimal form, so a binary fraction never moves a
 * cent (round 5, issue 15). Prices are written out in prices.json, never computed. Every sum after
 * this is in whole cents. Anything that is not an amount is refused.
 * @param {unknown} dollars
 */
export function cents(dollars) {
  const n = Number(dollars);
  if (!Number.isFinite(n) || n < 0) throw new Error('not a price');
  return Number(n.toFixed(2).replace('.', ''));
}
/** @param {number} price */
const taxCents = (price) => Math.round((cents(price) * TAX.percent) / 100);
/** @param {number} price dollars before tax @returns {number} the tax in dollars, rounded to the cent */
export const taxOn = (price) => taxCents(price) / 100;
/** @param {number} price @returns {number} what is charged: the price plus its tax */
export const withTax = (price) => (cents(price) + taxCents(price)) / 100;

/** What this package costs: the promo price with a good promo code, otherwise the full price. */
export const priceOf = (pkg, promo) => (promo ? pkg.promoPrice : pkg.price);

// Placeholders for Thomas to confirm before the site goes public.
// What the site says about delivery. The flyer is made by an automatic job that starts when the
// payment arrives and is emailed when that job finishes; no number of minutes or days is promised.
export const TURNAROUND = 'as soon as it is made';

// How long a flyer usually takes, and who to write to when it is late (Thomas's wording,
// 2026-12-07). Shown to the customer around payment. "Usually" is not a promise: the terms and
// the signed agreement still say "as soon as it is made". The bot's payment text says the same
// (USUAL_WAIT in leadfinder/textbot.py), so change both together.
export const USUAL_TIME = 'usually in 2 to 15 minutes';
export const USUAL_WAIT = `Flyers usually arrive in 2 to 15 minutes. If you haven't received yours by then, please reach out to our help team at ${CONTACT_EMAIL} and we'll be sure to take your inquiry.`;

/**
 * True when a Quality or Animated order came without a photo of the customer's own. Its flyer then
 * needs a photo from their website or a free library that passes our checks, and when none does a
 * person picks one by hand, so the 2-to-15-minute promise is not made for it.
 */
export const photoMissing = (order) => ['quality', 'animated'].includes(String(order?.package || '').split('-')[0]) && !(order?.photoFiles || []).length;

/** What to expect after paying, for this order. */
export const NO_PHOTO_WAIT = `You didn't send a photo, so we look for a good background photo for your flyer, first on your own website and then in free photo libraries. If we find one, your flyer is emailed to you, usually within 15 minutes. If not, we'll email you that it may take an hour or two longer while we pick a photo by hand; there's nothing you need to do. Questions: ${CONTACT_EMAIL}.`;
export const waitFor = (order) => (photoMissing(order) ? NO_PHOTO_WAIT : USUAL_WAIT);

/** "pat@example.com" -> "p•••@example.com": enough for the buyer to recognise, useless to anyone else. */
export const maskEmail = (email) => {
  const [name, domain] = String(email || '').split('@');
  return name && domain ? `${name[0]}•••@${domain}` : '';
};
export const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
// Old links: "three" and the Quality packages (no longer sold) open the Animated ones.
const ALIASES = { three: 'animated-3', quality: 'animated', 'quality-3': 'animated-3' };
export const findPackage = (id) => PACKAGES.find((p) => p.id === (ALIASES[id] || id));
// Packages no longer sold (Basic, retired Dec 9; Quality, retired Dec 17). An order placed before keeps its own saved
// price, so its pay link, thank-you page and records still work; a new order can't pick one.
const RETIRED = [
  { id: 'basic', tier: 'basic', qty: 1, name: 'Basic flyer', retired: true },
  { id: 'basic-3', tier: 'basic', qty: 3, name: '3 basic flyers', retired: true },
  { id: 'quality', tier: 'quality', qty: 1, name: 'Quality flyer', retired: true },
  { id: 'quality-3', tier: 'quality', qty: 3, name: '3 quality flyers', retired: true },
];
// What a retired tier was, for the signed agreement of an order placed before it was retired.
export const RETIRED_TIERS = [{ id: 'quality', name: 'Quality', blurb: 'Rebuilt from scratch around the problem your customer feels, your price and one real deal.' }];
/** The package of an order that already exists, including one no longer sold. */
export const orderedPackage = (id) => RETIRED.find((p) => p.id === id) || findPackage(id);

/** The order number a customer sees and can read out ("WAS-1001"). Older local orders without one show their id. */
export const orderNo = (o) => (o?.number ? `WAS-${o.number}` : o?.id || '');

/** "Tue, Dec 8, 10:22 AM" in Arizona time, the same style as the calling app. */
export const fmtWhen = (d) =>
  d
    ? new Date(d).toLocaleString('en-US', {
        timeZone: 'America/Phoenix',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

/** An order's payment state in plain words. */
export const PAY_WORDS = { paid: 'Paid', unpaid: 'Waiting for payment' };
