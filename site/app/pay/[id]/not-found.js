import Link from 'next/link';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata = { title: 'Order not found · Wright AI Solutions', robots: { index: false } };

// A pay link that matches no order. Shown with status 404 (the page calls notFound()).
export default function PayNotFound() {
  return (
    <main id="main" tabIndex={-1} className="wrap page">
      <h1 className="page-title">We couldn&apos;t find that order.</h1>
      <p className="muted">
        The link may be mistyped. If it came in our text, reply to that text and we&apos;ll send it again; otherwise email us at{' '}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Or <Link href="/order">order here</Link>.
      </p>
    </main>
  );
}
