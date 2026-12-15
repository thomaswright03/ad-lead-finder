import { emailFlyer } from './deliver';
import { alertOwner, draftMessage, emailOn, sendEmail } from './email';
import { flyerHold, paused } from './settings';
import { claimDelayMail, claimFlyerAlert, getOrder } from './store';
import { logged } from './log.js';
import { BUSINESS, CONTACT_EMAIL, orderNo } from './site';
import { appUrl } from './urls';

// The calling app's address, for the link in the owner's urgent email (the order's own page there).
const leadsApp = () => appUrl();

/**
 * The email that tells a customer their flyer will take a little longer, when neither their website
 * nor a free photo gave a good enough background. They are NOT asked for anything (Thomas, 2026-12-09):
 * the owner finds a photo by hand and the flyer is emailed as soon as it is made.
 */
function delayMail(order) {
  const first = (order.name || '').split(' ')[0] || 'there';
  return {
    to: order.email,
    subject: `Your flyer is on its way (order ${orderNo(order)})`,
    text:
      `Hi ${first},\n\nThank you for your order for ${order.business}. Your payment went through and your order is safe.\n\n` +
      `We ran into an issue getting a good background photo for your flyer, and we want to make sure your flyer is perfect, ` +
      `so it may take a little longer than planned: about an hour or two. There is nothing you need to do. ` +
      `We'll email your flyer to you as soon as it's ready.\n\n` +
      `Questions? Reply to this email or write to ${CONTACT_EMAIL}.\n\n${BUSINESS}`,
  };
}

/** The problems the fact check found on a finished flyer, one per line ('' or null = none). */
export const factProblems = (order) =>
  String(order?.flyer?.check || '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

/** The owner's urgent email: subject starts URGENT FLYER NOTICE so his assistant calls him; the link opens the order in the calling app. */
function urgentMail(order, told) {
  const link = `${leadsApp()}/flyers/${order.id}`;
  return {
    subject: `URGENT FLYER NOTICE: ${order.business} needs a photo (order ${orderNo(order)})`,
    text:
      `A paid flyer for ${order.business} is stuck: no good background photo was found on their website or in the free photo libraries.\n\n` +
      `${told}\n\n` +
      `Open the order, find a free photo and make the flyer:\n${link}\n\n` +
      `The page shows the flyer, why each photo was turned down, and how to find a free-to-use photo on Google.`,
  };
}

// What /api/alerts/flyer does when the flyer maker finishes an order (see that route).
/** Everything the endpoint does, with what it uses passed in so tests can run it without email. */
export async function flyerDone(id, deps = {}) {
  const {
    get = getOrder,
    claim = claimFlyerAlert,
    claimDelay = claimDelayMail,
    held = async () => (await flyerHold()) || (await paused().catch(() => true)), // paused: a finished flyer waits for the owner
    deliver = emailFlyer,
    alert = alertOwner,
    mailOn = emailOn,
    send = sendEmail,
  } = deps;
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

  // No photo was good enough: tell the customer it will take an hour or two (they are not asked for
  // anything), and send the owner an URGENT email that links straight to the order in the calling app.
  if (status === 'needs_photo' && order.status === 'paid') {
    let told;
    // Paused (or the switch cannot be read): no email to a customer, not even this one (round 5, issue 2).
    if (order.email && mailOn() && (await held().catch(logged('flyerDone: held()', true)))) {
      told = `Everything is paused (or flyer emails are on hold), so ${order.email} was NOT told about the delay. Tell them yourself if it matters.`;
    } else if (order.email && mailOn() && !(await claimDelay(order.id))) {
      told = `${order.email} was already told about the delay earlier, so they were not emailed again.`;
    } else if (order.email && mailOn()) {
      try {
        await send(delayMail(order));
        told = `${order.email} was emailed just now that the flyer will take about an hour or two.`;
      } catch (e) {
        told = `The email telling ${order.email} about the delay did not send (${e.message}).`;
      }
    } else {
      told = `The customer could not be told about the delay (${order.email ? 'email is not set up' : 'no email address'}).`;
    }
    ({ subject, text } = urgentMail(order, told));
    return { sent: await alert(subject, text, 'paid-order-stuck'), delivered: false };
  }

  if (status === 'done') {
    if (order.sentAt) return { sent: false };
    if (order.status !== 'paid') text = `${about} is made, but the order is not marked paid, so it was not emailed.`;
    else if (!mailOn()) text = `${about} is made, but email is not set up, so it was not sent.`;
    else if (factProblems(order).length) {
      // The flyer says something the order didn't (a deadline, another area, another phone...):
      // never email it by itself. The owner looks, fixes or remakes it, and presses Send.
      subject = `Flyer for ${order.business} is held: it doesn't match the order`;
      text =
        `${about} is made, but it was NOT emailed to the customer because it doesn't match what they ordered:\n\n` +
        factProblems(order)
          .map((p) => `- ${p}`)
          .join('\n') +
        `\n\nLook it over on the orders page. Send it as it is if it's right, or press "Make it again".`;
    } else if (await held().catch(logged('flyerDone: held()', true))) {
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
  // Only a paid order that needs you is emailed; "it was emailed to the customer" is not (Thomas, 2026-12-15).
  const sent = delivered || order.status !== 'paid' ? false : await alert(subject, `${text}\n\n${orders}`, 'paid-order-stuck');
  // What happened, in one line, for the flyer run's log (leadfinder/orders.py tell_site).
  return { sent, delivered, said: text.split('\n')[0].slice(0, 300) };
}
