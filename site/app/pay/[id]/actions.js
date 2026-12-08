'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { findPackage, TERMS_VERSION } from '@/lib/site';
import { getOrder, saveOrder } from '@/lib/store';
import { createCheckout, getCheckout, stripeOn } from '@/lib/stripe';

// The "Pay" button on a pay link. Opens Stripe's own checkout page for this order's amount:
// the card is typed there, never here and never by text.
export async function payNow(fd) {
  const order = await getOrder(String(fd.get('id') || ''));
  if (!order) redirect('/order');
  if (order.status === 'paid' || !stripeOn()) redirect(`/pay/${order.id}`);
  const pkg = findPackage(order.package);
  if (!pkg) redirect(`/pay/${order.id}?problem=1`);

  let url;
  try {
    // Pressed twice, or the link opened again: go back to the checkout that is still open.
    const open = order.checkoutId ? await getCheckout(order.checkoutId).catch(() => null) : null;
    if (open?.status === 'open' && open.url) {
      url = open.url;
    } else {
      const h = await headers();
      const origin = process.env.SITE_URL || `${h.get('x-forwarded-proto') || 'http'}://${h.get('host')}`;
      const session = await createCheckout({ order, pkg, origin, cancelUrl: `${origin}/pay/${order.id}` });
      await saveOrder({ ...order, termsAccepted: order.termsAccepted || { version: TERMS_VERSION, at: new Date().toISOString() }, checkoutId: session.id, checkoutIds: [...(order.checkoutIds || []), session.id].slice(-10) });
      url = session.url;
    }
  } catch (e) {
    console.error('Checkout did not open:', e.message);
    redirect(`/pay/${order.id}?problem=1`);
  }
  redirect(url);
}
