import { startFlyerRun } from '@/lib/kick';
import { getOrder, saveOrder } from '@/lib/store';
import { verifyWebhook } from '@/lib/stripe';

export const dynamic = 'force-dynamic';

// Stripe calls this when a checkout finishes, so an order is marked paid even if the customer
// closes the tab before the thank-you page loads.
export async function POST(req) {
  const body = await req.text();
  if (!verifyWebhook(body, req.headers.get('stripe-signature'))) return new Response('bad signature', { status: 400 });
  const event = JSON.parse(body);
  const s = event.data?.object;
  const paid = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)
    && s?.payment_status === 'paid';
  if (paid) {
    const order = await getOrder(s.metadata?.order_id || s.client_reference_id || '');
    if (order && order.status !== 'paid' && (!order.checkoutId || order.checkoutId === s.id)) {
      await saveOrder({ ...order, status: 'paid', paidAt: new Date().toISOString(), paidBy: 'stripe' });
      await startFlyerRun();
    }
  }
  return Response.json({ received: true });
}
