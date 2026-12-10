// Who earns the share on a paid order. No database here, so the rules can be tested on their own.

export const nameKey = (name) =>
  String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const time = (v) => (v ? new Date(v).getTime() : NaN);

/** What a person did on a lead, in the words shown on the Payouts page. */
export const KINDS = {
  import: 'Imported the lead',
  call: 'Logged a call',
  text: 'Sent a text',
  email: 'Sent an email',
  note: 'Added a note',
  takeover: 'Handed the chat back to the bot',
  edit: 'Edited the lead',
  given: 'Was given the lead',
  released: 'Lost the lead to the shared pool',
};

/** The actions that earn a sale. Notes, edits and handing a chat back to the bot are kept with the
 *  person's name too, but a one-word note should not claim a lead. Add a kind here to make it count. */
export const EARNS = ['import', 'call', 'text', 'given'];

/**
 * { person, basis, kind, at } for one paid order, or null when nobody earns a share on it.
 *  order:   the order's saved answers ({ paidAt, promo, ... })
 *  touches: everything anyone did on the order's lead ({ person, kind, at }); person is a name
 *  people:  everyone who can earn ({ key, rate, code, active })
 *  repeat:  true when this business already had a paid order before this one
 * A person earns when they imported the lead, logged a call on it or sent it a text (EARNS)
 * before the moment of payment. There is no time limit, and what they do after
 * the payment never counts. If more than one earning person was on the lead, the one the owner
 * gave it to wins, otherwise whoever was on it first. A lead that went back to the shared pool
 * (no follow-up for RELEASE_DAYS, or moved there by the owner) starts again: the next earning person
 * on it wins, and the earlier one earns nothing on it. Failing all that, the promo code: a
 * person's own code earns for that person. Only a business's first order earns: a repeat
 * order is the owner's alone, by either route.
 */
export function creditFor({ order, touches, people, repeat = false }) {
  const paid = time(order?.paidAt);
  if (Number.isNaN(paid) || repeat) return null;
  const earning = (people || []).filter((p) => p.active && p.rate > 0);
  const before = (touches || [])
    .map((t) => ({ ...t, person: earning.find((p) => p.key === nameKey(t.person)), ms: time(t.at) }))
    .filter((t) => t.ms < paid)
    .sort((a, b) => a.ms - b.ms);
  // Who owns the lead at the moment of payment (Thomas, 2026-12-10): the first earning person on it,
  // or the one the owner gave it to. A lead that went back to the shared pool ('released') belongs
  // to nobody until the next earning person works it, so the earlier caller's claim ends there.
  let owner = null;
  for (const t of before) {
    if (t.kind === 'released') owner = null;
    else if (t.person && t.kind === 'given') owner = t;
    else if (t.person && !owner && EARNS.includes(t.kind)) owner = t;
  }
  if (owner) return { person: owner.person, basis: 'lead', kind: owner.kind, at: owner.at };
  const code = String(order?.promo || '')
    .trim()
    .toUpperCase();
  if (code) {
    const person = earning.find((p) => p.code && p.code.toUpperCase() === code);
    if (person) return { person, basis: 'code' };
  }
  return null;
}

/** "2026-12" for a date, in the app's time zone. */
export const monthOf = (d, timeZone = 'America/Phoenix') => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(new Date(d)).slice(0, 7);

export const dollars = (cents) => `$${(Math.round(cents) / 100).toFixed(2)}`;

// What each package is called on a page.
export const PACKAGES = {
  basic: 'Basic flyer',
  'basic-3': '3 basic flyers',
  quality: 'Quality flyer',
  'quality-3': '3 quality flyers',
  animated: 'Animated flyer',
  'animated-3': '3 animated flyers',
};
