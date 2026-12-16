import Link from 'next/link';
import { agreementRows } from '@/lib/agreement';
import { notFound } from 'next/navigation';
import { CONTACT_EMAIL, orderedPackage, maskEmail, money, orderNo, taxOn, TAX_WORDS, waitFor, withTax } from '@/lib/site';
import { getOrder } from '@/lib/store';
import { stripeOn } from '@/lib/stripe';
import { payNow } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pay for your flyer · Wright AI Solutions', robots: { index: false } };

// The pay link the texting bot sends once it has taken an order: what was ordered, the price,
// and one button to Stripe's checkout. Opening the link changes nothing; only the button does.
// How to reach us: an order taken by text or on a call got our text (with this link), so it can reply
// to it; a website order never got one, so it gets our email.
/** " (tried at 3:41 PM)" from the time the failed try put in the link; blank for old ?problem=1 links. @param {string} at */
const tried = (at) => {
  const t = Number(at);
  return t > 1e12
    ? ` (tried at ${new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit', second: '2-digit' })} Arizona time)`
    : '';
};
const texted = (/** @type {{ source?: string }} */ order) => order.source === 'text' || order.source === 'call';
/** @param {{ source?: string }} order */
const reach = (order) =>
  texted(order) ? (
    'reply to our text'
  ) : (
    <>
      email us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
    </>
  );

export default async function Pay({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const order = await getOrder(id);
  const pkg = order && orderedPackage(order.package);
  if (!order || !pkg) notFound(); // the friendly page in ./not-found.js, with status 404
  if (order.status === 'paid') {
    return (
      <main id="main" tabIndex={-1} className="wrap page">
        <div className="kicker">Order {orderNo(order)}</div>
        <h1 className="page-title">
          Paid, thank you. <em>Your new ad is on the way.</em>
        </h1>
        <p className="muted">
          The flyer for <strong>{order.business}</strong> will be emailed to {maskEmail(order.email)}.
        </p>
        <p className="muted">{waitFor(order)}</p>
      </main>
    );
  }
  const rows = [
    ['Flyer', pkg.name],
    ['It advertises', order.service],
    ['Price to show', order.priceInfo],
    ['Deal to show', order.deal],
    ['Notes', order.notes],
    ['Emailed to', maskEmail(order.email)],
    ['Promo code', order.promo && order.fullPrice ? `${order.promo}: ${money(order.fullPrice)} on our website, you pay ${money(order.price)}` : ''],
    ['Price', money(order.price)],
    [TAX_WORDS, money(taxOn(order.price))],
    ['Total', money(withTax(order.price))],
  ];
  return (
    <main id="main" tabIndex={-1} className="wrap page pay">
      <div className="kicker">Order {orderNo(order)}</div>
      <h1 className="page-title">
        {pkg.name} for {order.business}
      </h1>
      <dl className="pay-rows">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {sp.processing && (
        <p className="notice" role="status">
          Your payment is being processed by your bank. There is nothing more to pay: we email you as soon as it clears.
        </p>
      )}
      {sp.updating && (
        <p className="notice" role="status">
          Your flyer is being updated with your changes right now. Nothing was charged. Try again in about 5 minutes.
        </p>
      )}
      {sp.problem && (
        <p className="err" role="alert">
          The payment page didn&apos;t open{tried(sp.problem)}. Nothing was charged. Try once more, or {reach(order)} and we&apos;ll sort it out.
        </p>
      )}
      {stripeOn() ? (
        <form action={payNow}>
          <input type="hidden" name="id" value={order.id} />
          <h3>Order agreement</h3>
          <dl className="pay-rows">
            {agreementRows(order).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {order.signed ? (
            <p className="muted">Signed by {order.signed.name}.</p>
          ) : (
            <div className="field sign">
              <label htmlFor="signature">Sign your order: type your full name</label>
              <input id="signature" name="signature" type="text" required autoComplete="off" maxLength={120} placeholder="First and last name" />
              {sp.sign && <small className="promo-bad">Type your first and last name to sign before paying.</small>}
              <small>Typing your name signs the agreement above. You get a copy by email.</small>
            </div>
          )}
          <button className="btn">
            {order.signed ? 'Pay' : 'Sign and pay'} {money(withTax(order.price))}
          </button>
        </form>
      ) : (
        <p className="notice">Payments aren&apos;t connected yet, so nothing can be charged.</p>
      )}
      <p className="muted small">
        You pay on Stripe&apos;s secure page. We never see your card number. Something wrong with the order? {texted(order) ? 'Reply to our text' : 'Email us'}
        {texted(order) ? (
          ''
        ) : (
          <>
            {' '}
            at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </>
        )}{' '}
        and we&apos;ll fix it before you pay.
      </p>
      <p className="muted agree">
        By signing and paying you agree to our <Link href="/terms">Terms of service</Link> and <Link href="/privacy">Privacy policy</Link>. All sales are final once your flyer is
        delivered.
      </p>
    </main>
  );
}
