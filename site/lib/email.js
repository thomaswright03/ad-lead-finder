import { BUSINESS } from './site';
// Emails go out through Resend (https://resend.com) from the business's own domain.
// Needs RESEND_API_KEY and EMAIL_FROM, e.g. "Wright AI Solutions <orders@wrightaisolutions.org>".
export const emailOn = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Resend gets this long; a flyer with a video attached is the biggest request. */
const EMAIL_TIMEOUT_MS = 20_000;

/**
 * `key`: the same key twice within 24 hours sends once (Resend's Idempotency-Key), so a retry
 * after a timeout, when Resend may already have taken the first try, can't email the customer twice.
 * @param {{ to: string, subject: string, text: string, attachments?: { filename: string, content: any }[], key?: string }} mail
 */
export async function sendEmail({ to, subject, text, attachments = [], key = '' }) {
  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key.slice(0, 256) }) },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [to],
        subject,
        text,
        ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
        attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') })),
      }),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' ? `no answer in ${EMAIL_TIMEOUT_MS / 1000} seconds` : e.cause?.code || e.message;
    console.error(`Resend (email): failed: ${why}`);
    throw new Error(`The email service did not answer (${why}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `Email service error ${res.status}`);
  return json;
}

/** The message the inbox offers before a flyer is sent; it can be edited there. */
export function draftMessage(order) {
  const first = (order.name || '').split(' ')[0] || 'there';
  const more = order.flyer?.more || [];
  if (more.length) {
    const all = [{ n: 1, caption: order.flyer?.caption || '' }, ...more];
    return `Hi ${first},\n\nYour ${all.length} new ads for ${order.business} are attached${order.flyer?.hasVideo ? ', each as a video with a still picture of it too' : ''}. They are ${all.length} different takes, numbered in the file names. Post them as Stories or Reels, or boost one in place of your current ad and swap in the next when it gets stale.\n\n${all.map((f) => `Caption for flyer ${f.n}:\n\n${f.caption || ''}`).join('\n\n')}\n\nWant anything changed? Reply to this email and tell us what.\n\n${BUSINESS}`;
  }
  return `Hi ${first},\n\nYour new ad for ${order.business} is attached${order.flyer?.hasVideo ? ' as a video, with a still picture of it too' : ''}. Post it as a Story or Reel, or boost it in place of your current ad.\n\nCaption to paste with it:\n\n${order.flyer?.caption || ''}\n\nWant anything changed? Reply to this email and tell us what.\n\n${BUSINESS}`;
}

/**
 * The only owner emails the site still sends (Thomas, 2026-12-15: email him only when somebody pays):
 * a paid order, a payment Stripe reports that needs a look (paid twice, or not matched to an order),
 * and a paid order that is stuck (no photo found, flyer failed or held back). Anything else is dropped.
 */
export const OWNER_KINDS = new Set(['paid', 'payment-problem', 'paid-order-stuck']);

/** Tell the owner something happened (ORDER_ALERT_TO), only for a kind in OWNER_KINDS. Never throws: an alert must not break an order. */
export async function alertOwner(subject, text, kind = '') {
  if (!OWNER_KINDS.has(kind) || !emailOn() || !process.env.ORDER_ALERT_TO) return false;
  try {
    await sendEmail({ to: process.env.ORDER_ALERT_TO, subject, text });
    return true;
  } catch (e) {
    console.error('Owner alert failed:', e.message);
    return false;
  }
}
