// Emails to you (never to leads). Settings, real environment variables on this app:
//   RESEND_API_KEY, EMAIL_FROM   your Resend key and a sender on your verified domain
//   BOT_ALERT_TO                 where alerts and the daily report go (ORDER_ALERT_TO is used when unset)
// Without them nothing is emailed; everything is still on the Bot page and in the inbox.
const to = () => String(process.env.BOT_ALERT_TO || process.env.ORDER_ALERT_TO || '').split(',').map((s) => s.trim()).filter(Boolean);

export const mailOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && to().length);

/** Sends one email to you. Never throws: an alert that fails must not undo what it reports. */
export async function mailOwner({ subject, text, html }, post = fetch) {
  if (!mailOn()) return false;
  try {
    const res = await post('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: to(), subject: String(subject).slice(0, 200), text, ...(html && { html }) }),
    });
    if (!res.ok) console.error('Email not sent:', res.status, (await res.text()).slice(0, 200));
    return res.ok;
  } catch (e) {
    console.error('Email not sent:', e.message);
    return false;
  }
}
