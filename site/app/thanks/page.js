import Link from 'next/link';
import { CONTACT_EMAIL, findPackage, maskEmail, money, TURNAROUND, USUAL_WAIT } from '@/lib/site';
import { getOrder } from '@/lib/store';
import { getCheckout, isOrdersCheckout, stripeOn } from '@/lib/stripe';
import { orderPaid } from '@/lib/paid';

export const metadata = { title: 'Order received · Wright AI Solutions' };

export default async function Thanks({ searchParams }) {
  const sp = await searchParams;
  const order = await getOrder(sp.order);
  if (!order) {
    return (
      <main className="wrap page">
        <h2>We couldn&apos;t find that order.</h2>
        <p><Link href="/order">Start a new order</Link></p>
      </main>
    );
  }

  if (stripeOn() && sp.session && isOrdersCheckout(order, sp.session) && order.status !== 'paid') {
    try {
      const s = await getCheckout(sp.session);
      if (s.payment_status === 'paid') {
        Object.assign(order, await orderPaid(order, 'stripe'));
      }
    } catch {}
  }

  const pkg = findPackage(order.package);
  return (
    <main className="wrap page">
      <div className="kicker">Order {order.id}</div>
      <h2>Got it. <em>Your new ad is on the way.</em></h2>
      <p className="muted" style={{ maxWidth: '36em' }}>
        We&apos;re remaking the ad for <strong>{order.business}</strong> ({pkg?.name}, {money(order.price)}).
        You&apos;ll get it by email at {maskEmail(order.email)} {TURNAROUND}.
      </p>
      <p className="muted" style={{ maxWidth: '36em' }}>{USUAL_WAIT}</p>
      {order.status !== 'paid' && (
        <p className="notice">{stripeOn() ? `We haven’t seen your payment come through yet. If you closed the checkout page, email ${CONTACT_EMAIL} with your order number and we’ll send a payment link.` : 'Payments aren’t connected yet, so no card was charged.'}</p>
      )}
      <p><Link href="/">Back to the home page</Link></p>
    </main>
  );
}
