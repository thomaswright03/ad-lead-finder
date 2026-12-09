import Link from 'next/link';

export const metadata = { title: 'Order not found · Wright AI Solutions', robots: { index: false } };

// A pay link that matches no order. Shown with status 404 (the page calls notFound()).
export default function PayNotFound() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <h2>We couldn&apos;t find that order.</h2>
      <p className="muted">
        The link may be mistyped. Reply to our text and we&apos;ll send it again, or <Link href="/order">order here</Link>.
      </p>
    </main>
  );
}
