// Who earns the share on a paid order. No database here, so the rules can be tested on their own.

/** A sale counts for a lead's owner when it is paid within this many days of their last call or text. */
export const WINDOW_DAYS = 60;

export const nameKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

const time = (v) => (v ? new Date(v).getTime() : NaN);

/**
 * { person, basis } for one paid order, or null when nobody earns a share on it.
 *  order:  the order's saved answers ({ paidAt, promo, ... })
 *  lead:   the lead the order came from, if any ({ owner, owner_since, owner_at })
 *  people: everyone who can earn ({ key, rate, code, active })
 * First the lead: its owner earns when they worked it before the payment and their latest call or
 * text was within the window. Otherwise the promo code: a person's own code earns for that person.
 */
export function creditFor({ order, lead, people, windowDays = WINDOW_DAYS }) {
  const paid = time(order?.paidAt);
  if (Number.isNaN(paid)) return null;
  const earning = (people || []).filter((p) => p.active && p.rate > 0);
  if (lead?.owner) {
    const person = earning.find((p) => p.key === nameKey(lead.owner));
    const since = time(lead.owner_since);
    const last = time(lead.owner_at);
    // A contact logged after the payment still shows they were on the lead; what matters is that
    // they started before it and had not gone quiet for longer than the window.
    if (person && since <= paid && Math.min(last, paid) >= paid - windowDays * 86400000) return { person, basis: 'lead' };
  }
  const code = String(order?.promo || '').trim().toUpperCase();
  if (code) {
    const person = earning.find((p) => p.code && p.code.toUpperCase() === code);
    if (person) return { person, basis: 'code' };
  }
  return null;
}

/** "2026-12" for a date, in the app's time zone. */
export const monthOf = (d, timeZone = 'America/Phoenix') =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(new Date(d)).slice(0, 7);

export const dollars = (cents) => `$${(Math.round(cents) / 100).toFixed(2)}`;
