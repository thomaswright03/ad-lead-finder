// Buying signs (Thomas, 2026-12-15, after the first sale: the bot finds who is interested and a person
// calls to close). A text that asks the price, how it works, picks a flyer, asks to see their own, or
// gives an email or a way to pay puts the lead at the top of the inbox's "Call now" tab with a
// "Ready to buy" mark. The bot keeps answering as before; the mark only tells a person to call.
// From the 12-15 bot review: Smart energy electric ("How do you work?", "How much?"), Kristas kare ("I like
// the first one"), Eternal Beauty Aesthetic ("¿Cuánto cobras?"), D1 Window Tint (gave an email),
// Perron Landscaping ("Can I see it first"). None of them got a call.

export const BUYING_TAG = 'ai-buying-sign';

/** @type {Array<[string, RegExp]>} */
const SIGNS = [
  ['asked the price', /\b(how much|what('?s| is| does)( the| it| that| this)? (price|cost)|price|pricing|cost|rates?\b|cu[aá]nto|precio|cobra)/i],
  ['asked how it works', /\bhow (do|does) (you|it|this|that) work|\bhow (do|would) (i|we) (get|order|start|pay)|c[oó]mo funciona/i],
  [
    'picked a flyer',
    /\b(i|we) (really |do |also |kinda |think i )?(like|love|want|prefer|pick|choose|liked|loved) (the )?(#?\d|first|second|third|1st|2nd|3rd|one|it|this|that|them|both|all)\b|\b(the )?(first|second|third|1st|2nd|3rd|#\d) one\b|\bme gusta (el|la) (primer|segund|tercer|\d)/i,
  ],
  ['asked to see their own', /\b(can i|could i|let me) see (it|mine|one|that)|\bshow me\b|\bsee it first\b/i],
  [
    'wants to order',
    /\b(i'?ll take|sign me up|let'?s do (it|this)|i'?m interested|we'?re interested|i want (one|it|them)|ready to (order|buy|pay)|zelle|venmo|cash ?app|pay(ment)?)\b/i,
  ],
  ['gave an email', /[\w.+-]+@[\w-]+(\.[\w-]+)+/],
];

// Not buying: a no, or a stop, even with one of the words above ("no thanks, the price is too high").
const NOT_BUYING = /\b(no thanks?|no thank you|not interested|too (much|expensive|high)|can'?t afford|stop|unsubscribe|no gracias)\b/i;

/** Why this text is a buying sign, or '' when it is not. @param {string} body */
export function buyingSign(body) {
  const text = String(body || '');
  if (!text.trim() || NOT_BUYING.test(text)) return '';
  const hit = SIGNS.find(([, re]) => re.test(text));
  return hit ? hit[0] : '';
}
