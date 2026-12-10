import { PRICE_LIST } from './prices.js';

// The opening texts, from Thomas's four scripts. {business} and {problem} are filled in per lead.
// Change the price or the wording here; nothing else needs to change.
// The promo code handed to the businesses you contact. The site shows the full prices and no code;
// the same code is checked by the site (site/lib/promo.js) and used by the bot (leadfinder/textbot.py).
export const CODE = (process.env.PROMO_CODE || PRICE_LIST.promo.code).trim().toUpperCase();
/** The lowest price with the promo code, from the one price list (prices.json). */
export const LOWEST = Math.min(...PRICE_LIST.packages.map((p) => p.promo)).toFixed(2);
const PRICE = process.env.TEXT_PRICE || `$${LOWEST} with promo code ${CODE}`;
export const SITE = process.env.TEXT_SITE || 'wrightaisolutions.org';

export const TEMPLATES = [
  {
    id: 'straight',
    name: '1. Straight pitch',
    text: "Saw {business}'s ad while scrolling and noticed you're paying to run it on Meta. {problem} I made these for similar companies and they're {price}: {site}",
  },
  { id: 'ask', name: '2. Ask first', text: 'Hey, is this {business}?' },
  { id: 'ask2', name: '2b. After they say yes', text: 'Can I send you an example of the ads I make? Might get more traction than your current ad.' },
  { id: 'ask3', name: '2c. After they say sure', text: "It's {price}. Here's an example: {site}" },
  {
    id: 'website',
    name: '3. Point to the website',
    text: "Creating ads for your business sucks. You're a business owner, not a photographer. Get a better ad from {site} for {price}.",
  },
  { id: 'chat', name: '4. Start the order in the chat', text: 'Can I send an ad to you?' },
  {
    id: 'chat2',
    name: '4b. After they say sure',
    text: "Great, just one question so it's something that works. Should the flyer explain the problem your service solves, or is the problem obvious and you just want to show what you do?",
  },
];

// The weak points the lead finder saves in leads.lazy_reasons (leadfinder/enrich.py, lazy_score),
// each as a sentence Thomas would really text. The internal list is never pasted into a text:
// a reason without a sentence here is simply left out.
export const PROBLEM_SENTENCES = {
  'no offer': "There isn't an offer in it, and an offer is usually what gets people to call.",
  'phone only in the image': "Your number is only in the picture, so people can't tap it to call.",
  'no button': "There's no call button on it, so people have to hunt for your number.",
  'short post text': "The post text is pretty short, so people scrolling don't get much reason to stop.",
  'mostly ALL CAPS': 'Text in all capital letters tends to get scrolled past.',
};

/** One short sentence on what is wrong with the lead's ad, or nothing. */
function problemLine(lead) {
  const found = String(lead.lazy_reasons || '')
    .split(/\s*[,;\n]\s*/)
    .map((r) => r.trim().toLowerCase());
  const key = Object.keys(PROBLEM_SENTENCES).find((k) => found.includes(k.toLowerCase()));
  return key ? PROBLEM_SENTENCES[key] : '';
}

/** code: the promo code to hand out, when the person texting has one of their own. */
export function fill(text, lead, code) {
  const own = String(code || '')
    .trim()
    .toUpperCase();
  return text
    .replaceAll('{business}', lead.business || 'your business')
    .replaceAll('{problem}', problemLine(lead))
    .replaceAll('{price}', own ? PRICE.replaceAll(CODE, own) : PRICE)
    .replaceAll('{site}', SITE)
    .replace(/ {2,}/g, ' ')
    .trim();
}

export const filled = (lead, code) => TEMPLATES.map((t) => ({ id: t.id, name: t.name, text: fill(t.text, lead, code) }));

// What to say when they pick up: Thomas's call script, word for word. "you" lines are the
// caller's, "them" lines are the answer to wait for. The goal of the call is permission to text
// the drafts ("Is this number good to text?"); a yes there is the "Interested" button.
/** @param {any} lead @param {string} [caller] */
export const callScript = (lead, caller) => [
  { who: 'you', line: `Hey is this ${lead.business || 'the owner'}?` },
  { who: 'them', line: 'Yes' },
  { who: 'you', line: `Great this is ${caller || 'me'}, Can I ask you a question?` },
  { who: 'them', line: 'Sure' },
  { who: 'you', line: 'I make social media flyers, and was wondering if I could send you some of my drafts for your social media?' },
  { who: 'them', line: 'yeah sure' },
  { who: 'you', line: 'Is this number good to text?' },
  { who: 'them', line: 'yes' },
  { who: 'you', line: 'Great let me know what you think.' },
];
