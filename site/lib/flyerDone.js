import { emailFlyer } from './deliver';
import { alertOwner, draftMessage, emailOn, sendEmail } from './email';
import { flyerHold } from './settings';
import { claimFlyerAlert, getOrder } from './store';
import { logged } from './log.js';
import { BUSINESS, CONTACT_EMAIL, orderNo } from './site';

/**
 * The email that asks a customer for a photo, when no free photo was good enough for their flyer.
 * It says what is needed, how to send it (a link to their own photo page) and that the order is safe.
 */
export function photoRequestMail(order, site = process.env.SITE_URL || '') {
  const first = (order.name || '').split(' ')[0] || 'there';
  const link = `${site.replace(/\/$/, '')}/photo/${order.id}`;
  return {
    to: order.email,
    subject: `One photo needed for your flyer (order ${orderNo(order)})`,
    text: `Hi ${first},\n\nThank you for your order for ${order.business}. Your payment went through and your order is safe.\n\n`
      + `To make your flyer we need one photo: none of the free stock photos we tried was a good enough fit for your business. `
      + `The best photo is one of a real job you did (a finished project, your team at work, or the problem you fix). A clear photo taken on a phone is perfect.\n\n`
      + `Send it here, it takes a minute:\n${link}\n\n`
      + `As soon as it arrives your flyer is made and emailed to you, usually within 15 minutes. `
      + `If you'd rather, reply to this email with the photo attached, or write to ${CONTACT_EMAIL}.\n\n${BUSINESS}`,
  };
}

// What /api/alerts/flyer does when the flyer maker finishes an order (see that route).
/** Everything the endpoint does, with what it uses passed in so tests can run it without email. */
export async function flyerDone(id, deps = {}) {
  const { get = getOrder, claim = claimFlyerAlert, held = flyerHold, deliver = emailFlyer, alert = alertOwner, mailOn = emailOn, send = sendEmail } = deps;
  const order = /^[\w-]{6,64}$/.test(id) ? await get(id) : null;
  const made = order?.flyer ? new Date(order.flyer.madeAt).toISOString() : '';
  if (!made || order.flyerAlert === made) return { sent: false };
  // Claim this result first, with one conditional update, so two calls at once cannot email the customer twice.
  if (!(await claim(order.id, made))) return { sent: false };

  const orders = `${process.env.SITE_URL || ''}/orders`;
  const about = `The flyer for ${order.business} (order ${orderNo(order)})`;
  const status = order.flyer.status;
  let delivered = false;
  let subject = `Flyer for ${order.business} needs you`;
  let text = `${about} ${status === 'needs_photo' ? 'needs a photo before it can be made' : status === 'failed' ? 'could not be made and needs a look' : status}.`;

  // No photo was good enough: ask the customer for one straight away, so they are never left
  // waiting without a word. The owner is told that they were asked.
  if (status === 'needs_photo' && order.status === 'paid') {
    if (order.email && mailOn()) {
      try {
        await send(photoRequestMail(order));
        subject = `Flyer for ${order.business}: the customer was asked for a photo`;
        text = `${about} needs a photo: no free photo was good enough. ${order.email} was emailed just now with a link to send one; the flyer is made as soon as it arrives. Nothing to do unless they write back by email.`;
      } catch (e) {
        text = `${about} needs a photo, and the email asking ${order.email} for one did not send (${e.message}). Ask them for a photo, then add it on the orders page.`;
      }
    } else {
      text = `${about} needs a photo, and the customer could not be emailed (${order.email ? 'email is not set up' : 'no email address'}). Ask them for a photo, then add it on the orders page.`;
    }
  }

  if (status === 'done') {
    if (order.sentAt) return { sent: false };
    if (order.status !== 'paid') text = `${about} is made, but the order is not marked paid, so it was not emailed.`;
    else if (!mailOn()) text = `${about} is made, but email is not set up, so it was not sent.`;
    else if (await held().catch(logged('flyerDone: held()', false))) {
      subject = `Flyer for ${order.business} is waiting for you`;
      text = `${about} is made. Flyer emails are on hold (Settings on the status page), so it was not emailed to the customer. Look it over and press Send on the orders page.`;
    } else {
      try {
        await deliver(order, draftMessage(order));
        delivered = true;
        subject = `Flyer for ${order.business} was emailed to the customer`;
        text = `${about} is made and was emailed to ${order.email} just now. Nobody looked at it first, so have a look and send a corrected one if anything is off.`;
      } catch (e) {
        text = `${about} is made, but the email to the customer did not send (${e.message}). Send it from the orders page.`;
      }
    }
  }
  const sent = await alert(subject, `${text}\n\n${orders}`);
  return { sent, delivered };
}
