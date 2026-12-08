import { agreementText } from './agreement';
import { alertOwner, emailOn, sendEmail } from './email';
import { startBotRun, startFlyerRun } from './kick';
import { findPackage, money, USUAL_WAIT } from './site';
import { saveOrder } from './store';

const site = () => process.env.SITE_URL || '';

/** The one place an order becomes paid: save it, start its flyer, tell the owner. */
export async function orderPaid(order, paidBy) {
  if (order.status === 'paid') return order;
  const paid = { ...order, status: 'paid', paidAt: new Date().toISOString(), paidBy };
  await saveOrder(paid);
  const started = await startFlyerRun();
  // Their copy of the signed agreement. A failed email must not undo a paid order.
  if (paid.signed && paid.email && emailOn()) {
    await sendEmail({
      to: paid.email, subject: `Your order with Wright AI Solutions (${paid.id})`,
      text: `Thank you for your order. This is your copy of the agreement you signed. Your flyer follows in a separate email. ${USUAL_WAIT}\n\n${agreementText(paid)}`,
    }).catch((e) => console.error('Agreement copy not sent:', e.message));
  }
  if (order.source === 'text') await startBotRun(order.phone);   // the bot texts them that the payment arrived
  await alertOwner(
    `Paid order: ${order.business}`,
    `${order.business} paid for ${findPackage(order.package)?.name || order.package} (${money(order.price)}).\n\n`
      + `${[order.name, order.phone, order.email].filter(Boolean).join(' · ')}${order.source === 'text' ? ' · ordered by text' : ''}\n`
      + `Sells: ${order.service}\n\n`
      + (started ? 'The flyer is being made now. It is emailed to the customer as soon as it is made, and you get an email when that happens (or if it needs you).' : 'The flyer is made on the next daily run.')
      + `\n\n${site()}/orders`,
  );
  return paid;
}
