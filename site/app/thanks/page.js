import Link from 'next/link';
import { findPackage, money, TURNAROUND } from '@/lib/site';
import { getOrder, saveOrder } from '@/lib/store';
import { getCheckout, stripeOn } from '@/lib/stripe';
import { startFlyerRun } from '@/lib/kick';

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

  if (stripeOn() && sp.session && order.checkoutId === sp.session && order.status !== 'paid') {
    try {
      const s = await getCheckout(sp.session);
      if (s.payment_status === 'paid') {
        order.status = 'paid';
        order.paidAt = new Date().toISOString();
        order.paidBy = 'stripe';
        await saveOrder(order);
        await startFlyerRun();
      }
    } catch {}
  }

  const pkg = findPackage(order.package);
  return (
    <main className="wrap page">
      <div className="kicker">Order {order.id}</div>
      <h2>Got it, {order.name.split(' ')[0]}. <em>Your new ad is on the way.</em></h2>
      <p className="muted" style={{ maxWidth: '36em' }}>
        We&apos;re remaking the ad for <strong>{order.business}</strong> ({pkg?.name}, {money(order.price)}).
        You&apos;ll get it at {order.email} and by text at {order.phone} within {TURNAROUND}.
      </p>
      {order.status !== 'paid' && (
        <p className="notice">{stripeOn() ? 'We haven’t seen your payment come through yet. If you closed the checkout page, reply to our text and we’ll send a payment link.' : 'Payments aren’t connected yet, so no card was charged.'}</p>
      )}
      <p><Link href="/">Back to the home page</Link></p>
    </main>
  );
}
