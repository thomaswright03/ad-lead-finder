import Link from 'next/link';

export const metadata = { title: 'Order not found · Wright AI Solutions', robots: { index: false } };

// The thank-you page without a matching order. Shown with status 404 (the page calls notFound()).
export default function ThanksNotFound() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <h1 className="page-title">We couldn&apos;t find that order.</h1>
      <p className="muted">
        The link may be old or mistyped. <Link href="/order">Start a new order</Link>, or email us if you already paid.
      </p>
    </main>
  );
}
