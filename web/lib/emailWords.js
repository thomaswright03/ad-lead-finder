import { fill } from './templates.js';

// Emails to a business that asked on a call to be emailed instead of texted ("Requested an email").
// No database here, so tests can read it. Sending is lib/emails.js.

/** A believable email address: something@something.tld, at most 200 characters. */
export const isEmail = (/** @type {unknown} */ v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '')) && String(v).length <= 200;
export const cleanEmail = (/** @type {unknown} */ v) =>
  String(v || '')
    .trim()
    .toLowerCase()
    .slice(0, 200);

// The scripts in the Emails box. {business}, {problem}, {price} and {site} are filled in as in the
// texts (lib/templates.js); {name} is the person sending it. Change the wording here.
export const EMAIL_TEMPLATES = [
  {
    id: 'after_call',
    name: '1. Right after the call',
    subject: 'The flyers we talked about, {business}',
    text:
      'Hi,\n\n' +
      'Thanks for taking my call just now. As promised, here is the short version by email.\n\n' +
      'We make clean, eye-catching flyers for local businesses to run as Facebook and Instagram ads, so more people stop scrolling and call you. {problem}\n\n' +
      'Examples and how it works: https://{site}\n' +
      'Price: {price}.\n\n' +
      'If you want one, just reply to this email or order at the link.\n\n' +
      '{name}\nWright AI Solutions',
  },
  {
    id: 'check_in',
    name: '2. Checking in a few days later',
    subject: 'Quick follow-up, {business}',
    text:
      'Hi,\n\n' +
      'Just checking in on the flyer examples I sent over. Any questions I can answer?\n\n' +
      'You can see the examples again here: https://{site} ({price}).\n\n' +
      '{name}\nWright AI Solutions',
  },
];

/** The scripts filled in for one lead and the person sending.
 * @param {any} lead @param {string | null | undefined} code @param {string | null | undefined} name */
export const filledEmails = (lead, code, name) =>
  EMAIL_TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    subject: fill(t.subject, lead, code),
    text: fill(t.text, lead, code)
      .replaceAll('{name}', String(name || '').trim() || 'The Wright AI Solutions team')
      .replace(/ +\n/g, '\n'),
  }));

/**
 * The lines the law asks for at the end of every email to a business (CAN-SPAM): who sent it, a
 * real postal address (EMAIL_POSTAL_ADDRESS) and a working way to stop the emails. Added by the
 * app under what the person wrote; nobody can leave it out.
 * @param {{ postal: string, unsubscribe: string }} parts
 */
export const footer = ({ postal, unsubscribe }) =>
  '\n\n--\n' + `Wright AI Solutions, ${postal}\n` + "You're getting this because you asked us on the phone to email you. " + `To get no more emails from us: ${unsubscribe}`;

/** Why an email to this lead cannot go out, in plain words, or '' when it can.
 * @param {{ lead: any, address: string, optedOut: boolean, isPaused: boolean, mailReady: boolean, postal: string }} facts */
export function emailBlock({ lead, address, optedOut, isPaused, mailReady, postal }) {
  if (!lead) return 'This lead could not be found. Reload the page.';
  if (lead.status === 'do_not_call') return 'This business asked not to be contacted, so no email was sent.';
  if (!isEmail(address)) return 'This lead has no usable email address. Add it first.';
  if (optedOut) return `${address} used the unsubscribe link, so it is never emailed again.`;
  if (isPaused) return 'Everything is paused (Settings), so no email was sent.';
  if (!mailReady) return 'Email is not switched on: RESEND_API_KEY and EMAIL_FROM are missing on this app.';
  if (!postal) return 'Add EMAIL_POSTAL_ADDRESS (your business mailing address) to this app in Vercel first. The law requires it in every email to a business.';
  return '';
}
