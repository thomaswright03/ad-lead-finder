import Link from 'next/link';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="oops">
      <p className="code">Page not found</p>
      <h1>There is nothing at this address.</h1>
      <p className="muted">The link may be old, or the lead may have been deleted.</p>
      <div className="row">
        <Link prefetch={false} href="/" className="btn primary">
          Back to the first page
        </Link>
      </div>
    </main>
  );
}
