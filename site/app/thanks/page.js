import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CONTACT_EMAIL, orderedPackage, maskEmail, money, orderNo, TURNAROUND, waitFor, withTax } from '@/lib/site';
import { getOrder } from '@/lib/store';
import { getCheckout, isOrdersCheckout, paidAmounts, stripeOn } from '@/lib/stripe';
import { orderPaid } from '@/lib/paid';
import ClearDraft from './ClearDraft';
import { logged } from '@/lib/log';

export const metadata = { title: 'Order received · Wright AI Solutions' };
export const dynamic = 'force-dynamic';

export default async function Thanks({ searchParams }) {
  const sp = await searchParams;
  const order = await getOrder(sp.order);
  if (!order) notFound(); // the friendly page in ./not-found.js, with status 404

  if (stripeOn() && sp.session && isOrdersCheckout(order, sp.session) && order.status !== 'paid') {
    try {
      const s = await getCheckout(sp.session);
      if (s.payment_status === 'paid') {
        Object.assign(order, await orderPaid({ ...order, paidSession: sp.session, ...paidAmounts(s) }, 'stripe'));
      }
    } catch (e) {
      logged('thanks: checking the Stripe payment', null)(e); // the webhook still marks it paid
    }
  }

  const pkg = orderedPackage(order.package);
  // Payments not connected (a test or preview site, or lost Stripe keys): the order is only saved.
  // One plain message, never "paid", and no flyer promise: flyers are made only for paid orders.
  if (order.status !== 'paid' && !stripeOn()) {
    return (
      <main id="main" tabIndex={-1} className="wrap page">
        <ClearDraft />
        <div className="kicker">Order {orderNo(order)}</div>
        <h1 className="page-title">
          Got it. <em>Your order is saved.</em>
        </h1>
        <p className="notice saved-only" style={{ maxWidth: '36em' }}>
          Payments aren&apos;t connected on this site yet, so no card was charged and your flyer is not being made yet. We saved your order for <strong>{order.business}</strong> (
          {pkg?.name}, {money(withTax(order.price))} with tax). Your flyer is made once it is paid: to finish your order, email {CONTACT_EMAIL} with your order number (
          {orderNo(order)}).
        </p>
        <p>
          <Link href="/" prefetch={false}>
            Back to the home page
          </Link>
        </p>
      </main>
    );
  }
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <ClearDraft />
      <div className="kicker">Order {orderNo(order)}</div>
      <h1 className="page-title">
        Got it. <em>Your new ad is on the way.</em>
      </h1>
      <p className="muted" style={{ maxWidth: '36em' }}>
        We&apos;re remaking the ad for <strong>{order.business}</strong> ({pkg?.name}, {money(order.paidTotal ?? withTax(order.price))} with tax). You&apos;ll get it by email at{' '}
        {maskEmail(order.email)} {TURNAROUND}.
      </p>
      <p className="muted" style={{ maxWidth: '36em' }}>
        {waitFor(order)}
      </p>
      {order.status !== 'paid' && (
        <p className="notice">{`We haven’t seen your payment come through yet. If you closed the checkout page, email ${CONTACT_EMAIL} with your order number (${orderNo(order)}) and we’ll send a payment link.`}</p>
      )}
      <p>
        <Link href="/" prefetch={false}>
          Back to the home page
        </Link>
      </p>
    </main>
  );
}
