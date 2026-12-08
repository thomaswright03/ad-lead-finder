// The strip at the top of Call today: the seven stops a sale goes through, in order, and how the
// live numbers are worded. No database here, so it can be tested alone. Counts come from lib/pipeline.js.

const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
export const dollars = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/**
 * who: 'you' (you or your caller do it), 'auto' (happens by itself), 'them' (the business owner).
 * line: what is at that stop right now. alert: something there that needs you, or null.
 */
export function stops(c = {}, { owner = true, site = 'wrightaisolutions.org' } = {}) {
  const z = (k) => Number(c[k]) || 0;
  return [
    { key: 'find', name: 'Find leads', who: 'auto', href: '/leads',
      line: n(z('newToday'), 'new today', 'new today'), alert: null },
    { key: 'call', name: 'Call', who: 'you', href: '/',
      line: n(z('toCall'), 'to call', 'to call'),
      alert: z('dncDue') ? { text: n(z('dncDue'), 'needs the Do Not Call check', 'need the Do Not Call check'), href: '/dnc' } : null },
    { key: 'text', name: 'First text', who: 'auto', href: '/texts',
      line: n(z('waiting'), 'waiting for an answer', 'waiting for an answer'), alert: null },
    { key: 'order', name: 'Order by text', who: 'auto', href: '/texts',
      line: n(z('talking'), 'talking with the bot', 'talking with the bot'),
      alert: z('needsYou') ? { text: n(z('needsYou'), 'needs you', 'need you'), href: '/bot' } : null },
    { key: 'pay', name: 'Pay', who: 'them', href: '/texts?tag=ai-order-link-sent',
      line: n(z('payLink'), 'has the pay link', 'have the pay link'), alert: null },
    { key: 'flyer', name: 'Flyer made', who: 'auto', href: `https://${site}/orders`,
      line: z('making') ? n(z('making'), 'being made', 'being made') : `${z('sent')} sent in 30 days`,
      alert: z('stuck') ? { text: n(z('stuck'), 'order needs you', 'orders need you'), href: `https://${site}/orders` } : null },
    { key: 'payout', name: 'Payout', who: 'you', href: '/payouts',
      line: owner ? `${dollars(z('owedCents'))} to pay out` : `${dollars(z('owedCents'))} coming to you`, alert: null },
  ];
}

export const WHO = { you: 'You', auto: 'By itself', them: 'They do it' };
