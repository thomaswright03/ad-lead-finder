import Link from 'next/link';
import { findPackage, maskEmail, money } from '@/lib/site';
import { getOrder } from '@/lib/store';
import { stripeOn } from '@/lib/stripe';
import { payNow } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pay for your flyer · Wright AI Solutions', robots: { index: false } };

// The pay link the texting bot sends once it has taken an order: what was ordered, the price,
// and one button to Stripe's checkout. Opening the link changes nothing; only the button does.
export default async function Pay({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const order = await getOrder(id);
  const pkg = order && findPackage(order.package);
  if (!order || !pkg) {
    return (
      <main className="wrap page">
        <h2>We couldn&apos;t find that order.</h2>
        <p className="muted">The link may be mistyped. Reply to our text and we&apos;ll send it again, or <Link href="/order">order here</Link>.</p>
      </main>
    );
  }
  if (order.status === 'paid') {
    return (
      <main className="wrap page">
        <div className="kicker">Order {order.id}</div>
        <h2>Paid, thank you. <em>Your new ad is on the way.</em></h2>
        <p className="muted">The flyer for <strong>{order.business}</strong> will be emailed to {maskEmail(order.email)}.</p>
      </main>
    );
  }
  const rows = [['Flyer', pkg.name], ['It advertises', order.service], ['Price to show', order.priceInfo], ['Deal to show', order.deal], ['Notes', order.notes], ['Emailed to', maskEmail(order.email)],
    ['Promo code', order.promo && order.fullPrice ? `${order.promo}: ${money(order.fullPrice)} regular price, you pay ${money(order.price)}` : '']];
  return (
    <main className="wrap page pay">
      <div className="kicker">Order {order.id}</div>
      <h2>{pkg.name} for {order.business}</h2>
      <dl className="pay-rows">
        {rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {sp.problem && <p className="notice">The payment page didn&apos;t open. Try once more, or reply to our text and we&apos;ll sort it out.</p>}
      {stripeOn() ? (
        <form action={payNow}>
          <input type="hidden" name="id" value={order.id} />
          <button className="btn">Pay {money(order.price)}</button>
        </form>
      ) : <p className="notice">Payments aren&apos;t connected yet, so nothing can be charged.</p>}
      <p className="muted small">You pay on Stripe&apos;s secure page. We never see your card number. Something wrong with the order? Reply to our text and we&apos;ll fix it before you pay.</p>
      <p className="muted agree">By paying you agree to our <Link href="/terms">Terms of service</Link> and <Link href="/privacy">Privacy policy</Link>. All sales are final once your flyer is delivered.</p>
    </main>
  );
}
