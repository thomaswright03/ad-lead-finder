// Made by scripts/sync-shared.mjs from prices.json at the top of the repository. Do not edit here:
// change prices.json and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
export const PRICE_LIST = {
  "_about": "The one price list (Thomas's prices). 'full' is what anyone on the website pays; 'promo' is the price with the promo code, which is given only to businesses we contact. Both are written out, never computed. The texting bot reads this file; the website and the calling app read copies made by `node scripts/sync-shared.mjs` (site/lib/prices.js, web/lib/prices.js). Tests fail when a copy differs.",
  "promo": {
    "code": "FLYER40",
    "percent": 40
  },
  "packages": [
    {
      "id": "basic",
      "tier": "basic",
      "qty": 1,
      "name": "Basic flyer",
      "full": 24.99,
      "promo": 14.99
    },
    {
      "id": "basic-3",
      "tier": "basic",
      "qty": 3,
      "name": "3 basic flyers",
      "full": 51.99,
      "promo": 31.19
    },
    {
      "id": "quality",
      "tier": "quality",
      "qty": 1,
      "name": "Quality flyer",
      "full": 31.99,
      "promo": 19.19
    },
    {
      "id": "quality-3",
      "tier": "quality",
      "qty": 3,
      "name": "3 quality flyers",
      "full": 64.99,
      "promo": 38.99
    },
    {
      "id": "animated",
      "tier": "animated",
      "qty": 1,
      "name": "Animated flyer",
      "full": 47.99,
      "promo": 28.79
    },
    {
      "id": "animated-3",
      "tier": "animated",
      "qty": 3,
      "name": "3 animated flyers",
      "full": 97.99,
      "promo": 58.79
    }
  ]
};
