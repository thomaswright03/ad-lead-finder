// Emails to you (never to leads): a lead agreed to buy by text (orderAgreedMail, sent from
// lib/bot.js when the pay-link text goes out), a text that reads like a crisis, the daily report
// and the monthly records reminder. Not for ordinary replies or flagged bot texts: those are in
// the inbox and on the Bot page. The "paid" email comes from the website, not from here.
// Settings, real environment variables on this app:
//   RESEND_API_KEY, EMAIL_FROM   your Resend key and a sender on your verified domain
//   BOT_ALERT_TO                 where alerts and the daily report go (ORDER_ALERT_TO is used when unset)
// Without them nothing is emailed; everything is still on the Bot page and in the inbox.
const to = () => String(process.env.BOT_ALERT_TO || process.env.ORDER_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);

export const mailOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && to().length);

/** Sends one email to you. Never throws: an alert that fails must not undo what it reports. */
/** @param {{ subject: string, text: string, html?: string }} mail */
export async function mailOwner({ subject, text, html }, post = fetch) {
  if (!mailOn()) return false;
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
  const app = (process.env.APP_URL || process.env.CALLING_APP_URL || 'https://lead-calls-parkless.vercel.app').replace(/\/$/, '');
  const digits = String(lead?.phone || '').replace(/\D/g, '').slice(-10);
  const phone = digits.length === 10 ? digits : '';
  return {
    subject: `Order agreed: ${business} (waiting for payment)`,
    text: `${business} agreed to buy by text and was sent the pay link. Nothing is charged until they pay there; you get another email when they do.\n\n`
      + `${String(note || '').replace(/^AI took an order by text: /, 'The order: ')}\n\n`
      + `The text they got:\n"${text}"\n\n`
      + `${phone ? `${app}/texts?c=${phone}` : app}`,
  };
}
