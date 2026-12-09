import Link from 'next/link';
import { CONTACT_EMAIL } from '@/lib/site';

export const metadata = { title: 'Page not found · Wright AI Solutions', robots: { index: false } };

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="wrap oops">
      <p className="code">Page not found</p>
      <h1>There&apos;s nothing at this address.</h1>
      <p>The link may be old or mistyped. You can still see examples and prices on the home page, or order a flyer.</p>
      <div className="cta">
        <Link href="/" className="btn">
          Go to the home page
        </Link>
        <Link href="/order" className="btn ghost">
          Order a flyer
        </Link>
      </div>
      <p className="muted fine">
        Looking for an order you placed? Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </main>
  );
}
