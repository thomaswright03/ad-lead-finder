import { emailFlyer } from './deliver';
import { alertOwner, draftMessage, emailOn } from './email';
import { flyerHold } from './settings';
import { claimFlyerAlert, getOrder } from './store';
import { logged } from './log.js';
import { orderNo } from './site';

// What /api/alerts/flyer does when the flyer maker finishes an order (see that route).
/** Everything the endpoint does, with what it uses passed in so tests can run it without email. */
export async function flyerDone(id, deps = {}) {
  const { get = getOrder, claim = claimFlyerAlert, held = flyerHold, deliver = emailFlyer, alert = alertOwner, mailOn = emailOn } = deps;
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
