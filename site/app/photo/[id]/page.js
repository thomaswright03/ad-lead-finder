import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CONTACT_EMAIL, maskEmail, orderNo } from '@/lib/site';
import { getOrder } from '@/lib/store';
import PhotoForm from './PhotoForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Send a photo for your flyer · Wright AI Solutions', robots: { index: false } };

// Linked from the email a customer gets when none of the free photos was good enough for their
// flyer (lib/flyerDone.js). The long order id in the link is the only key to the order.
export default async function Photo({ params }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();
  const status = order.flyer?.status;
  const waiting = order.status === 'paid' && (status === 'needs_photo' || status === 'failed');
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <div className="kicker">Order {orderNo(order)}</div>
      {waiting ? (
        <>
          <h1 className="page-title">
            One photo, and <em>your flyer is on its way.</em>
          </h1>
          <p className="muted" style={{ maxWidth: '36em' }}>
            Your order for <strong>{order.business}</strong> is paid and safe. None of the free photos we tried was a good enough fit, so we need one of yours. As soon as it
            arrives your flyer is made and emailed to {maskEmail(order.email)}.
          </p>
          <PhotoForm id={order.id} email={maskEmail(order.email)} />
        </>
      ) : status === 'done' ? (
        <>
          <h1 className="page-title">Your flyer is made.</h1>
          <p className="muted">
            It was emailed to {maskEmail(order.email)}. No photo is needed now. Can&apos;t find it? Check your spam folder or write to {CONTACT_EMAIL}.
          </p>
        </>
      ) : order.status !== 'paid' ? (
        <>
          <h1 className="page-title">This order isn&apos;t paid yet.</h1>
          <p className="muted">
            A photo can be sent once it is. <Link href={`/pay/${order.id}`}>Go to the payment page</Link>.
          </p>
        </>
      ) : (
        <>
          <h1 className="page-title">Your flyer is being made.</h1>
          <p className="muted">No photo is needed now. It will be emailed to {maskEmail(order.email)}, usually within 15 minutes.</p>
        </>
      )}
      <p className="muted small">Questions? Write to {CONTACT_EMAIL}.</p>
    </main>
  );
}
