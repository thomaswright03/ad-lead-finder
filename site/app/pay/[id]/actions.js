'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cleanSignature, signedNow } from '@/lib/agreement';
import { orderedPackage, TERMS_VERSION } from '@/lib/site';
import { getOrder, saveOrder } from '@/lib/store';
import { orderPaid } from '@/lib/paid';
import { checkoutOrigin, createCheckout, getCheckout, paidAmounts, samePrice, stripeOn } from '@/lib/stripe';
import { logged } from '@/lib/log';
import { paused } from '@/lib/settings';
import { flyerChanging } from '@/lib/flyerChanging';

// The "Pay" button on a pay link. Opens Stripe's own checkout page for this order's amount:
// the card is typed there, never here and never by text.
/** @param {FormData} fd */
export async function payNow(fd) {
  const order = await getOrder(String(fd.get('id') || ''));
  if (!order) redirect('/order');
  if (order.status === 'paid' || !stripeOn()) redirect(`/pay/${order.id}`);
  // The master switch: no payment page opens while everything is paused.
  if (await paused().catch(() => true)) redirect(`/pay/${order.id}?problem=${Date.now()}`);
  const pkg = orderedPackage(order.package);
  if (!pkg) redirect(`/pay/${order.id}?problem=${Date.now()}`);
  // Bought from their sample flyers, and one is being changed right now (Thomas, 2026-12-16): no card
  // page until the change is done, or they would pay for the flyer as it was.
  if (await flyerChanging(order).catch(logged('pay link: flyerChanging()', false))) redirect(`/pay/${order.id}?updating=${Date.now()}`);
  // An order taken by text is signed here: their typed full name, before the card page opens.
  const signature = cleanSignature(fd.get('signature'));
  if (!order.signed && !signature) redirect(`/pay/${order.id}?sign=1`);
  const signed = order.signed || signedNow(signature);
  if (!order.signed) await saveOrder({ ...order, signed });

  // Their last checkout is already finished: never open a new one (they would pay twice). Paid:
  // mark it paid now (the webhook may not have arrived yet). Finished but not yet paid (a bank
  // payment still clearing): say it is being processed.
  const last = order.checkoutId ? await getCheckout(order.checkoutId).catch(logged('pay link: getCheckout()', null)) : null;
  if (last?.status === 'complete') {
    if (last.payment_status === 'paid') await orderPaid({ ...order, signed, paidSession: last.id || order.checkoutId, ...paidAmounts(last) }, 'stripe');
    redirect(`/pay/${order.id}${last.payment_status === 'paid' ? '' : '?processing=1'}`);
  }

  let url;
  // ?problem= carries the time of this try, so a second failure reads differently from the first.
  try {
    // Pressed twice, or the link opened again: go back to the checkout that is still open, unless it was
    // opened at another price (the calling app can put the promo price on an unpaid order).
    const open = last;
    if (open?.status === 'open' && open.url && samePrice(open, order)) {
      url = open.url;
    } else {
      const h = await headers();
      const origin = checkoutOrigin(h);
      const session = await createCheckout({ order, pkg, origin, cancelUrl: `${origin}/pay/${order.id}` });
      await saveOrder({
        ...order,
        signed,
        termsAccepted: order.termsAccepted || { version: TERMS_VERSION, at: new Date().toISOString() },
        checkoutId: session.id,
        checkoutIds: [...(order.checkoutIds || []), session.id].slice(-10),
      });
      url = session.url;
    }
  } catch (e) {
    console.error('Checkout did not open:', e.message);
    redirect(`/pay/${order.id}?problem=${Date.now()}`);
  }
  redirect(url);
}
