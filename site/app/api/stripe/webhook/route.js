import { alertOwner } from '@/lib/email';
import { orderPaid } from '@/lib/paid';
import { secondPayment } from '@/lib/paid';
import { orderNo } from '@/lib/site';
import { getOrder } from '@/lib/store';
import { isOrdersCheckout, paidAmounts, verifyWebhook } from '@/lib/stripe';

export const dynamic = 'force-dynamic';

// Money arrived that needs a person, and the email to the owner could not go out: answer 500 so
// Stripe sends the event again (it retries for days, and its dashboard shows the failing webhook),
// instead of the alert being lost.
/** @param {string} what @param {string} session */
function unsent(what, session) {
  console.error(`Stripe webhook: the "${what}" alert for checkout ${session} could not be emailed; asking Stripe to retry.`);
  return Response.json({ received: true, alerted: false }, { status: 500 });
}

// Stripe calls this when a checkout finishes, so an order is marked paid even if the customer
// closes the tab before the thank-you page loads.
/** @param {Request} req */
export async function POST(req) {
  const body = await req.text();
  if (!verifyWebhook(body, req.headers.get('stripe-signature'))) return new Response('bad signature', { status: 400 });
  const event = JSON.parse(body);
  const s = event.data?.object;
  const paid = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type) && s?.payment_status === 'paid';
  if (paid) {
    const id = s.metadata?.order_id || s.client_reference_id || '';
    const order = await getOrder(id);
    const amount = typeof s.amount_total === 'number' ? `$${(s.amount_total / 100).toFixed(2)}` : 'an amount';
    if (order && order.status !== 'paid' && (!order.checkoutId || isOrdersCheckout(order, s.id))) {
      await orderPaid({ ...order, paidSession: s.id, ...paidAmounts(s) }, 'stripe');
    } else if (order && order.status === 'paid' && secondPayment(order, s.id)) {
      // The order was already paid by another checkout (or by hand): this customer may have paid twice.
      const told = await alertOwner(
        `Second payment for order ${orderNo(order)}: ${order.business}`,
        `Stripe says ${amount} was paid (checkout ${s.id}) for order ${orderNo(order)} (${order.business}), but that order was already paid${order.paidSession ? ` by checkout ${order.paidSession}` : order.paidBy ? ` (${order.paidBy})` : ''}.\n\n` +
          `The customer may have paid twice. Check both payments in Stripe and refund the extra one.\n\n${process.env.SITE_URL || ''}/orders`,
        'payment-problem',
      );
      if (!told) return unsent('second payment', s.id);
    } else if (!order || (order.status !== 'paid' && order.checkoutId && !isOrdersCheckout(order, s.id))) {
      // Money arrived that no order will be marked paid for: a person has to look.
      const told = await alertOwner(
        'Stripe payment not matched to an order',
        `Stripe says ${amount} was paid (checkout ${s.id}) for order "${id || '(none)'}", but ${order ? 'that order is waiting on a different checkout' : 'no such order was found'}, so nothing was marked paid and no flyer was started.\n\nOpen the payment in Stripe and the order on the Orders page, then use "Mark paid" if it is right.`,
        'payment-problem',
      );
      if (!told) return unsent('payment not matched', s.id);
    }
  }
  return Response.json({ received: true });
}
