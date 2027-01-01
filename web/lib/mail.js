// Emails to you (Thomas, 2026-12-15: "I only want to get an email to my personal email if somebody
// pays"). The paid-order email comes from the order site, not from here. From this app only two still
// go out: your sign-in code (you can't sign in without it) and a text that reads like a crisis.
// Every other owner email (order agreed / pay link sent, daily report, records reminder, scheduled-job
// alerts) is built but NOT sent: mailOwner drops any email whose kind is not in OWNER_KINDS. Those
// things are still on the Bot page, the inbox and the status page. One email goes to a customer: the pay link for an order
// they just placed on a call (payLinkMail, mailCustomer), because they asked for it. Not for ordinary replies or flagged bot texts: those are in
// the inbox and on the Bot page. The "paid" email comes from the website, not from here.
// Settings, real environment variables on this app:
//   RESEND_API_KEY, EMAIL_FROM   your Resend key and a sender on your verified domain
//   BOT_ALERT_TO                 where alerts and the daily report go (ORDER_ALERT_TO is used when unset)
// Without them nothing is emailed; everything is still on the Bot page and in the inbox.
import { paused } from './settings';
import { appUrl as ownUrl } from './urls';
import { PRICE_LIST } from './prices.js';
const to = () =>
  String(process.env.BOT_ALERT_TO || process.env.ORDER_ALERT_TO || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const mailOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && to().length);

/** The only owner emails this app still sends. Anything else passed to mailOwner is dropped. */
export const OWNER_KINDS = new Set(['sign-in', 'crisis']);

/** Sends one email to you, only when its kind is in OWNER_KINDS. Never throws: an alert that fails must not undo what it reports. */
/** @param {{ subject: string, text: string, html?: string, kind?: string }} mail */
export async function mailOwner({ subject, text, html, kind = '' }, post = fetch) {
  if (!OWNER_KINDS.has(kind) || !mailOn()) return false;
  try {
    const res = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: to(), subject: String(subject).slice(0, 200), text, ...(html && { html }) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.error('Email not sent:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Email not sent:', e.message);
    return false;
  }
}

/** The email for "a lead agreed to buy by text and got the pay link". `note` is the bot's order summary. */
export function orderAgreedMail(lead, note, text) {
  const business = lead?.business || 'A lead';
  const app = appUrl();
  const digits = String(lead?.phone || '')
    .replace(/\D/g, '')
    .slice(-10);
  const phone = digits.length === 10 ? digits : '';
  return {
    subject: `Order agreed: ${business} (waiting for payment)`,
    text:
      `${business} agreed to buy by text and was sent the pay link. Nothing is charged until they pay there; you get another email when they do.\n\n` +
      `${String(note || '').replace(/^AI took an order by text: /, 'The order: ')}\n\n` +
      `The text they got:\n"${text}"\n\n` +
      `${phone ? `${app}/texts?c=${phone}` : app}`,
  };
}

const appUrl = () => ownUrl({ self: true });

/** The email to you for "a lead ordered on a call and has the pay link". `summary` is callOrderSummary(). */
export function callOrderMail(lead, summary, { by = '', link = '', emailed = false, texted = false } = {}) {
  const business = lead?.business || 'A lead';
  return {
    subject: `Order agreed: ${business} (waiting for payment)`,
    text:
      `${business} ordered on a call${by ? ` with ${by}` : ''} and has the pay link. Nothing is charged until they pay there; you get another email when they do.\n\n` +
      `The order: ${summary}\n\n` +
      `${emailed && texted ? 'The pay link was emailed and texted to them' : emailed ? 'The pay link was emailed to them' : texted ? 'The pay link was texted to them' : 'The pay link was NOT emailed or texted to them (the caller has it to pass on)'}: ${link}\n\n` +
      `${lead?.ref ? `${appUrl()}/leads/${lead.ref}` : appUrl()}`,
  };
}

/** The one email a customer gets from this app: the pay link for the order they placed on a call. */
export function payLinkMail(data, { number = null, link, name }) {
  const price = Number(data.price).toFixed(2);
  const promo = data.promo ? ` with your promo code ${data.promo} (website price $${Number(data.fullPrice).toFixed(2)})` : '';
  const flyers = String(data.package || '').endsWith('-3') ? 'Your flyers are' : 'Your flyer is';
  return {
    to: data.email,
    subject: `Your pay link from Wright AI Solutions${number ? ` (order WAS-${number})` : ''}`,
    text:
      'Thank you for your order on the phone just now.\n\n' +
      `${name} for ${data.business || 'your business'}: $${price}${promo}, plus ${PRICE_LIST.tax.percent}% Tempe sales tax, shown before you pay.\n\n` +
      `Pay here: ${link}\n\n` +
      "You pay on Stripe's secure page. We never ask for a card number by phone, text or email. " +
      `${flyers} made once the payment arrives and emailed to this address.\n\n` +
      'Wright AI Solutions',
  };
}

/** Sends one email to a customer. Never throws; false when it did not go out. */
/** @param {{ to: string, subject: string, text: string }} mail */
export async function mailCustomer({ to: address, subject, text }, post = fetch) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !address) return false;
  // Every email to a customer stops while everything is paused (a switch that cannot be read counts as paused).
  if (process.env.DATABASE_URL && (await paused().catch(() => true))) return false;
  try {
    const res = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [address],
        subject: String(subject).slice(0, 200),
        text,
        ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.error('Pay link email not sent:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Pay link email not sent:', e.message);
    return false;
  }
}

/** Sends one email to one of the people who work leads (a password reset link). Not stopped by the
 *  Pause everything switch: it goes to your own team, never to a customer. Never throws. */
/** @param {{ to: string, subject: string, text: string }} mail */
export async function mailPerson({ to: address, subject, text }, post = fetch) {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !address) return false;
  try {
    const res = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [address], subject: String(subject).slice(0, 200), text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) console.error('Reset email not sent:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Reset email not sent:', e.message);
    return false;
  }
}
