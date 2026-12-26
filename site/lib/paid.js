import { agreementText } from './agreement';
import { alertOwner, emailOn, sendEmail } from './email';
import { startBotRun, startFlyerRun } from './kick';
import { orderedPackage, money, orderNo, taxOn, waitFor } from './site';
import { showPhone } from './orderCheck';
import { claimPaid } from './store';
import { tellContracts } from './tellApp';
import { paused as isPaused } from './settings';

const site = () => process.env.SITE_URL || '';

/**
 * Is this paid checkout a second payment on an order that is already paid? Not when it is the
 * checkout that paid it (Stripe sends an event more than once). Orders paid before the paying
 * checkout was recorded count their latest checkout as the one that paid.
 */
export function secondPayment(order, sessionId) {
  if (order.paidSession) return order.paidSession !== sessionId;
  return !(order.paidBy === 'stripe' && order.checkoutId === sessionId);
}

/**
 * The one place an order becomes paid: save it, start its flyer, tell the owner. Safe to call twice
 * at once (the Stripe webhook and the customer's return): only the call that really marks it paid
 * starts the flyer and sends the emails.
 * @param {any} order @param {string} paidBy @param {any} [deps]
 */
export async function orderPaid(order, paidBy, deps = {}) {
  const {
    claim = claimPaid,
    startFlyer = startFlyerRun,
    startBot = startBotRun,
    send = sendEmail,
    alert = alertOwner,
    mailOn = emailOn,
    paused = isPaused,
    tell = tellContracts,
  } = deps;
  if (order.status === 'paid') return order;
  const paid = await claim(order, paidBy);
  if (!paid) return { ...order, status: 'paid' }; // the other call got there first and does the rest
  const started = await startFlyer();
  // Their copy of the signed agreement. A failed email must not undo a paid order.
  // Not while everything is paused, or when the switch cannot be read (round 5, issue 2): the payment is
  // recorded either way, and the agreement is on the order for the owner to send afterwards.
  if (paid.signed && paid.email && mailOn() && !(await paused().catch(() => true))) {
    await send({
      to: paid.email,
      subject: `Your order with Wright AI Solutions (${orderNo(paid)})`,
      text: `Thank you for your order (order number ${orderNo(paid)}). This is your copy of the agreement you signed. Your flyer follows in a separate email. ${waitFor(paid)}\n\n${agreementText(paid)}`,
    }).catch((e) => console.error('Agreement copy not sent:', e.message));
  }
  if (order.source === 'text')
    await startBot(order.phone); // the bot texts them that the payment arrived
  else if (order.source === 'email') await startBot(''); // a whole bot run: it emails them that the payment arrived
  await alert(
    `Paid order: ${order.business}`,
    `${order.business} paid for order ${orderNo(order)}: ${orderedPackage(order.package)?.name || order.package} (${money(order.price)} + ${money(order.tax ?? taxOn(order.price))} Tempe sales tax).\n\n` +
      `${[order.name, showPhone(order.phone), order.email].filter(Boolean).join(' · ')}${order.source === 'text' ? ' · ordered by text' : order.source === 'email' ? ' · ordered by email' : ''}\n` +
      `Sells: ${order.service}\n\n` +
      (started
        ? 'The flyer is being made now. It is emailed to the customer as soon as it is made, and you only get another email if it needs you.'
        : 'The flyer is made on the next daily run.') +
      `\n\n${site()}/orders`,
    'paid',
  );
  await tell(); // the buyer goes to the contract app
  return paid;
}
