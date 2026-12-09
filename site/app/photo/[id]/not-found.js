import Link from 'next/link';

export const metadata = { title: 'Order not found · Wright AI Solutions', robots: { index: false } };

// A photo link that matches no order. Shown with status 404 (the page calls notFound()).
export default function PhotoNotFound() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <h1 className="page-title">We couldn&apos;t find that order.</h1>
      <p className="muted">
        The link may be mistyped. Use the link in our email, or write to us and we&apos;ll send it again, or <Link href="/order">order here</Link>.
      </p>
    </main>
  );
}
