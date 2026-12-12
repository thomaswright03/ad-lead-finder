// Settings > Usage > Twilio (Thomas, 2026-12-12): what Twilio's usage records mean, in plain words.
// No network and no database here (tested in test/twilioUsage.test.mjs); lib/twilioUsage.js asks Twilio.

/**
 * The lines shown, in order. Each is one of Twilio's usage categories
 * (https://www.twilio.com/docs/usage/api/usage-record). None of them contains another, so they can be added up.
 * @type {[category: string, name: string, unit: string][]}
 */
export const LINES = [
  ['sms-outbound', 'Texts sent', 'texts'],
  ['sms-inbound', 'Texts received', 'texts'],
  ['mms-outbound', 'Picture texts sent', 'picture texts'],
  ['mms-inbound', 'Picture texts received', 'picture texts'],
  ['sms-messages-carrierfees', 'Carrier fees on texts', 'texts'],
  ['mms-messages-carrierfees', 'Carrier fees on picture texts', 'picture texts'],
  ['lookups', 'Line checks (Lookup)', 'checks'],
  ['phonenumbers', 'Phone number rental', 'numbers'],
  ['a2p-registration-fees', 'Texting registration (A2P 10DLC)', ''],
];

/** Usage-record list from Twilio -> { total, lines, other }. Prices come back as negative or as strings; both are fine. */
/** @param {{ category?: string, count?: string | number | null, price?: string | number | null }[]} records */
export function summarize(records) {
  /** @type {Map<string, { count: number, price: number }>} */
  const by = new Map();
  for (const r of records || []) {
    if (!r?.category) continue;
    by.set(r.category, { count: Math.abs(Number(r.count) || 0), price: Math.abs(Number(r.price) || 0) });
  }
  const lines = LINES.map(([category, name, unit]) => ({ category, name, unit, count: by.get(category)?.count ?? 0, price: by.get(category)?.price ?? 0 }));
  const listed = lines.reduce((s, l) => s + l.price, 0);
  const total = by.has('totalprice') ? (by.get('totalprice')?.price ?? 0) : listed;
  return { total: cents(total), lines, other: cents(Math.max(total - listed, 0)) };
}

/** Rounds money to the cent, so 0.30000000004 shows as 0.30. @param {number} n */
const cents = (n) => Math.round(n * 100) / 100;

/** "$1.23", or "$0.0079" for less than a cent. @param {number} n */
export function money(n) {
  const v = Number(n) || 0;
  if (v > 0 && v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "+16232632526" -> "(623) 263-2526"; anything else as it is. @param {string} p */
export function prettyPhone(p) {
  const m = String(p || '').match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : String(p || '');
}

/** How long an answer is kept before Twilio is asked again. */
export const CACHE_MS = 5 * 60_000;
