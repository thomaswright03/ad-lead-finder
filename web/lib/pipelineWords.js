// The strip at the top of Call today: the seven stops a sale goes through, in order, and how the
// live numbers are worded. No database here, so it can be tested alone. Counts come from lib/pipeline.js.

const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
export const dollars = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

// One count: the big number, the small words under it, and both as one line.
const at = (value, unit) => ({ value: String(value), unit, line: `${value} ${unit}` });

/**
 * who: 'you' (you or your caller do it), 'auto' (happens by itself), 'them' (the business owner).
 * value + unit (line is both together): what is at that stop right now.
 * alert: something there that needs you, or null.
 */
export function stops(c = {}, { owner = true, sales = false } = {}) {
  const z = (k) => Number(c[k]) || 0;
  return [
    { key: 'find', name: 'Find leads', who: 'auto', href: '/leads?step=new', ...at(z('newToday'), 'new today'), alert: null },
    {
      key: 'call',
      name: 'Call',
      who: 'you',
      href: '/',
      ...at(z('toCall'), 'to call'),
      alert: z('dncDue') ? { text: `${z('dncDue')} to check`, more: 'Not checked against the Do Not Call Registry in the last 31 days', href: '/dnc' } : null,
    },
    { key: 'text', name: 'First text', who: 'auto', href: '/texts?step=waiting', ...at(z('waiting'), 'waiting for an answer'), alert: null },
    {
      key: 'order',
      name: 'Order by text',
      who: 'auto',
      href: '/texts?step=talking',
      ...at(z('talking'), 'talking with the bot'),
      alert: z('needsYou') ? { text: n(z('needsYou'), 'needs you', 'need you'), href: sales ? '/texts?tab=needs' : '/bot' } : null,
    },
    { key: 'pay', name: 'Pay', who: 'them', href: '/texts?step=pay', ...at(z('payLink'), z('payLink') === 1 ? 'has the pay link' : 'have the pay link'), alert: null },
    {
      key: 'flyer',
      name: 'Flyer made',
      who: 'auto',
      href: '/flyers',
      ...(z('making') ? at(z('making'), 'being made') : at(z('sent'), 'sent in 30 days')),
      alert: z('stuck') ? { text: n(z('stuck'), 'order needs you', 'orders need you'), href: '/flyers' } : null,
    },
    { key: 'payout', name: 'Payout', who: 'you', href: '/payouts', ...at(dollars(z('owedCents')), owner ? 'to pay out' : 'coming to you'), alert: null },
  ];
}

// What a list is called when a stop on the strip opened it.
export const STEP_NAMES = { new: 'Found today', waiting: 'Waiting for an answer', talking: 'Talking with the bot', pay: 'Has the pay link' };

export const WHO = { you: 'You', auto: 'Runs by itself', them: 'The customer' };
