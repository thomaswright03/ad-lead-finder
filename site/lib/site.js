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
export const TERMS_VERSION = '2026-12-08';

// The prices below are the full prices: what anyone who finds the site pays. Businesses we reach
// out to get a promo code (lib/promo.js) that takes PROMO_PERCENT off. No crossed-out prices: a
// "was" price is only shown once the service has really sold at it.
export const PROMO_PERCENT = 40;
/** The price after a promo code, to the cent. */
export const withPromo = (price, percent = PROMO_PERCENT) => Math.round(price * (100 - percent)) / 100;

// Each tier sells as 1 flyer or a 3-pack.
export const TIERS = [
  {
    id: 'basic',
    name: 'Basic',
    single: 24.99,
    pack: 51.99,
    blurb: 'Your ad on a clean template: your headline, price and phone number.',
    includes: ['9:16 for Stories and Reels', 'Plain template layout', 'Caption with hashtags'],
  },
  {
    id: 'quality',
    name: 'Quality',
    single: 31.99,
    pack: 64.99,
    popular: true,
    blurb: 'Rebuilt from scratch around the problem your customer feels, your price and one real deal.',
    includes: ['Custom 9:16 flyer', 'Hook written for your customer', 'Real photo of the problem, never AI art', 'Caption with hashtags'],
  },
  {
    id: 'animated',
    name: 'Animated',
    single: 47.99,
    pack: 97.99,
    blurb: 'A quality flyer with motion, like the hook typing out or the price stamping in, to stop the scroll in Reels and Stories.',
    includes: ['Custom 9:16 flyer', 'Short looping animation (video file)', 'Still version included', 'Caption with hashtags'],
  },
];

// Orderable packages: "quality" is 1 flyer, "quality-3" is the 3-pack.
export const PACKAGES = TIERS.flatMap((t) => [
  { id: t.id, tier: t.id, qty: 1, name: `${t.name} flyer`, price: t.single },
  { id: `${t.id}-3`, tier: t.id, qty: 3, name: `3 ${t.name.toLowerCase()} flyers`, price: t.pack },
]);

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

/** "pat@example.com" -> "p•••@example.com": enough for the buyer to recognise, useless to anyone else. */
export const maskEmail = (email) => {
  const [name, domain] = String(email || '').split('@');
  return name && domain ? `${name[0]}•••@${domain}` : '';
};
/** "602-555-0142" -> "the number ending in 42". */
export const maskPhone = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  return d.length >= 4 ? `the number ending in ${d.slice(-2)}` : '';
};

export const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
const ALIASES = { three: 'quality-3' }; // old link
export const findPackage = (id) => PACKAGES.find((p) => p.id === (ALIASES[id] || id));
