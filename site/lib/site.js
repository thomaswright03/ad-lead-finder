// Everything a customer sees about the offer lives here, so prices and promises change in one place.
export const BUSINESS = 'Wright AI Solutions';
// Who the customer is dealing with, as shown in the terms, the privacy policy and the footer.
export const LEGAL_NAME = 'Wright AI Solutions LLC';
export const ADDRESS = '28 E 14 Street, Tempe, AZ 85281';
export const CONTACT_EMAIL = 'admin@wright-ai-solutions.com';
// Change this date whenever the terms or the privacy policy change: it is saved with each order
// as the version the customer agreed to.
export const TERMS_VERSION = '2026-12-07';

// Thomas's rule: crossed-out list price = round sale price / 0.4 (prices end in .99, the list uses the whole dollar).
const list = (sale) => Math.round(((Math.round(sale)) / 0.4) * 100) / 100;

// Each tier sells as 1 flyer or a 3-pack.
export const TIERS = [
  {
    id: 'basic',
    name: 'Basic',
    single: 14.99,
    pack: 30.99,
    blurb: 'Your ad on a clean template: your headline, price and phone number.',
    includes: ['9:16 for Stories and Reels', 'Plain template layout', 'Caption with hashtags'],
  },
  {
    id: 'quality',
    name: 'Quality',
    single: 18.99,
    pack: 38.99,
    popular: true,
    blurb: 'Rebuilt from scratch around the problem your customer feels, your price and one real deal.',
    includes: ['Custom 9:16 flyer', 'Hook written for your customer', 'Real photo of the problem, never AI art', 'Caption with hashtags'],
  },
  {
    id: 'animated',
    name: 'Animated',
    single: 28.99,
    pack: 58.99,
    blurb: 'A quality flyer with motion, like the hook typing out or the price stamping in, to stop the scroll in Reels and Stories.',
    includes: ['Custom 9:16 flyer', 'Short looping animation (video file)', 'Still version included', 'Caption with hashtags'],
  },
].map((t) => ({ ...t, singleList: list(t.single), packList: list(t.pack) }));

// Orderable packages: "quality" is 1 flyer, "quality-3" is the 3-pack.
export const PACKAGES = TIERS.flatMap((t) => [
  { id: t.id, tier: t.id, qty: 1, name: `${t.name} flyer`, sale: t.single, list: t.singleList },
  { id: `${t.id}-3`, tier: t.id, qty: 3, name: `3 ${t.name.toLowerCase()} flyers`, sale: t.pack, list: t.packList },
]);

export const SALE_LABEL = '40% off';

// Placeholders for Thomas to confirm before the site goes public.
export const TURNAROUND = '2 business days';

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
