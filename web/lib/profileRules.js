// The rules for a person's profile, with no database in them (tested in test/profile.test.mjs):
// how they want their share paid, and what counts as a real email, phone number or handle.

/** The ways a share can be paid out, in the order they are offered. */
/** @type {Record<string, { name: string, ask: string, example: string }>} */
export const PAY_METHODS = {
  zelle: { name: 'Zelle', ask: 'The email or phone number your Zelle uses', example: 'you@example.com or 602-555-0123' },
  paypal: { name: 'PayPal', ask: 'Your PayPal email, or your paypal.me name', example: 'you@example.com or paypal.me/yourname' },
  venmo: { name: 'Venmo', ask: 'Your Venmo username', example: '@your-name' },
  applecash: { name: 'Apple Cash', ask: 'The phone number or email of your Apple account', example: '602-555-0123' },
};

const EMAIL = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** A typed email in lower case, or '' when it does not look like one. @param {unknown} email */
export function cleanEmail(email) {
  const e = String(email || '')
    .trim()
    .toLowerCase();
  return e.length <= 120 && EMAIL.test(e) ? e : '';
}

/** "602-555-0123" or "+1 (602) 555-0123" -> "6025550123"; anything else -> ''. @param {unknown} phone */
export function cleanPhone(phone) {
  const m = String(phone || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? m[1] : '';
}

/** "6025550123" -> "(602) 555-0123", for showing. */
export const showPhone = (/** @type {string} */ d) => (/^\d{10}$/.test(String(d || '')) ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(d || ''));

/**
 * Checks the handle for a payout method and tidies it.
 * @param {string} method a key of PAY_METHODS
 * @param {string} handle what they typed
 * @returns {{ handle: string } | { error: string }}
 */
export function checkHandle(method, handle) {
  const raw = String(handle || '').trim();
  if (!method) return raw ? { error: 'Pick how you want to be paid first.' } : { handle: '' };
  const m = PAY_METHODS[method];
  if (!m) return { error: 'Pick Zelle, PayPal, Venmo or Apple Cash.' };
  if (!raw) return { error: `Type ${m.ask.charAt(0).toLowerCase()}${m.ask.slice(1)}.` };
  const email = cleanEmail(raw);
  const phone = cleanPhone(raw);
  if (method === 'zelle' || method === 'applecash') {
    if (email) return { handle: email };
    if (phone) return { handle: showPhone(phone) };
    return { error: `For ${m.name}, type an email or a 10-digit phone number.` };
  }
  if (method === 'venmo') {
    const name = raw.replace(/^@/, '');
    if (/^[A-Za-z0-9_-]{5,30}$/.test(name)) return { handle: `@${name}` };
    return { error: 'A Venmo username is 5 to 30 letters, digits, - or _, like @your-name.' };
  }
  // PayPal: an email or a paypal.me name.
  if (email) return { handle: email };
  const me = raw.match(/^(?:https?:\/\/)?(?:www\.)?paypal\.me\/([A-Za-z0-9]{1,20})\/?$/i) || raw.match(/^@?([A-Za-z0-9]{1,20})$/);
  if (me) return { handle: `paypal.me/${me[1]}` };
  return { error: 'For PayPal, type your PayPal email or your paypal.me name.' };
}

/** "Venmo @your-name", or '' when no method is saved. @param {string | null} method @param {string | null} handle */
export function payWords(method, handle) {
  const m = PAY_METHODS[method || ''];
  return m ? `${m.name}${handle ? ` ${handle}` : ''}` : '';
}

/** How long a reset link works, and how soon another can be sent to the same person. */
export const RESET_MINUTES = 30;
export const RESET_GAP_SECONDS = 120;

/** The same answer whoever is asked about, so the page never tells anyone who has an account. */
export const RESET_SENT_WORDS =
  'If that name, email or phone number belongs to someone here with an email or phone on their profile, a reset link is on its way. It works once, for 30 minutes.';
