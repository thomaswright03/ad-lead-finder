import { findPackage } from '@/lib/site';
import { stripeOn } from '@/lib/stripe';
import OrderForm from './OrderForm';

export const metadata = { title: 'Order your flyer · Wright AI Solutions' };

export default async function OrderPage({ searchParams }) {
  const sp = await searchParams;
  const pkg = findPackage(sp.package)?.id || 'animated';
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <div className="kicker">Order</div>
      <h1 className="page-title">Let&apos;s fix your ad.</h1>
      <p className="muted">Takes about two minutes. You&apos;ll get your flyer by email.</p>
      {sp.canceled && <p className="notice">Payment was canceled. Your details are below if you want to try again.</p>}
      <OrderForm initialPackage={pkg} promo={sp.promo || sp.code || ''} payOn={stripeOn()} />
    </main>
  );
}
