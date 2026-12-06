// Everything a customer sees about the offer lives here, so prices and promises change in one place.
export const BUSINESS = 'Wright AI Solutions';

// Thomas's rule: list price = sale price / 0.4, shown crossed out next to the sale price.
const list = (sale) => Math.round((sale / 0.4) * 100) / 100;

export const PACKAGES = [
  {
    id: 'basic',
    name: 'Basic flyer',
    sale: 15,
    blurb: 'Your ad on a clean template: your headline, price and phone number.',
    includes: ['1 flyer, 9:16 for Stories and Reels', 'Plain template layout', 'Caption with hashtags'],
  },
  {
    id: 'quality',
    name: 'Quality flyer',
    sale: 19,
    popular: true,
    blurb: 'Rebuilt from scratch around the problem your customer feels, your price and one real deal.',
    includes: ['1 custom flyer, 9:16', 'Hook written for your customer', 'Real photo of the problem, never AI art', 'Caption with hashtags'],
  },
  {
    id: 'animated',
    name: 'Animated flyer',
    sale: 29,
    blurb: 'Your quality flyer with motion, like the hook typing out or the price stamping in, so it stops the scroll in Reels and Stories.',
    includes: ['1 custom flyer, 9:16', 'Short looping animation (video file)', 'Still version included', 'Caption with hashtags'],
  },
  {
    id: 'three',
    name: '3 quality flyers',
    sale: 49,
    blurb: 'Three different custom flyers, so you can test which one brings in the most calls.',
    includes: ['3 custom flyers, 9:16', 'Three different hooks to test', 'Real photos only', 'Captions with hashtags'],
  },
].map((p) => ({ ...p, list: list(p.sale) }));

export const SALE_LABEL = '40% off';

// Placeholders for Thomas to confirm before the site goes public.
export const TURNAROUND = '2 business days';
export const REVISIONS = 'one round of changes';

export const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
export const findPackage = (id) => PACKAGES.find((p) => p.id === id);
