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
    // Priority Leads (Thomas, 2026-12-17): the leads who texted the bot, most texts first, to call and close.
    {
      key: 'priority',
      name: 'Priority Leads',
      who: 'you',
      href: '/priority',
      ...at(z('priority'), 'to call'),
      alert: z('callBacks') ? { text: n(z('callBacks'), 'call back due', 'call backs due'), href: '/priority' } : null,
    },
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

// The side menu shows First text, Order by text and Pay as one Messages place (Thomas, 2026-12-11):
// they are one inbox, filtered by stage. The three stops stay separate everywhere else (counts,
// Bottleneck, Results); only the menu groups them. `parts` keeps each stage's own number and list.
export const MESSAGE_STEPS = ['text', 'order', 'pay'];
/** @type {Record<string, string>} */
const SHORT = { text: 'waiting', order: 'talking', pay: 'pay link' };
/** @type {Record<string, string>} */
const STAGE = { text: 'waiting', order: 'talking', pay: 'pay' };

/** @typedef {{ key: string, stage: string, name: string, value: string, short: string, line: string, href: string }} Part */
/**
 * The menu's places: the stops, with the three texting stops folded into Messages.
 * @param {ReturnType<typeof stops>} list
 * @returns {{ key: string, name: string, who: string, href: string, value: string, unit: string, line: string, alert: { text: string, href: string, more?: string } | null, parts?: Part[] }[]}
 */
export function menuStops(list) {
  const msgs = list.filter((s) => MESSAGE_STEPS.includes(s.key));
  if (!msgs.length) return list;
  const total = msgs.reduce((sum, s) => sum + (Number(s.value) || 0), 0);
  const parts = msgs.map((s) => ({ key: s.key, stage: STAGE[s.key], name: s.name, value: s.value, short: SHORT[s.key], line: s.line, href: s.href }));
  const messages = {
    key: 'inbox',
    name: 'Messages',
    who: 'auto',
    href: '/texts',
    ...at(total, 'in progress'),
    parts,
    alert: msgs.find((s) => s.alert)?.alert || null,
  };
  const first = list.indexOf(msgs[0]);
  return [...list.slice(0, first), messages, ...list.slice(first).filter((s) => !MESSAGE_STEPS.includes(s.key))];
}

// What a list is called when a stop on the strip opened it.
export const STEP_NAMES = { new: 'Found today', waiting: 'Waiting for an answer', talking: 'Talking with the bot', pay: 'Has the pay link' };

export const WHO = { you: 'You', auto: 'Runs by itself', them: 'The customer' };
