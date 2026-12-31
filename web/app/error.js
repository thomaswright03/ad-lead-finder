'use client';
import Link from 'next/link';
import { useEffect } from 'react';

// Shown when a page fails to load. Plain words only: no error codes or technical text.
export default function Error({ error, reset }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main" tabIndex={-1} className="oops">
      <p className="code">Something went wrong</p>
      <h1>This page didn&apos;t load.</h1>
      <p className="muted">Nothing you typed on another page was lost. Try again in a moment. If it keeps happening, the owner can see what is down on the status page.</p>
      <div className="row">
        <button className="btn primary" onClick={() => reset()}>
          Try again
        </button>
        <Link prefetch={false} href="/" className="btn">
          Back to the first page
        </Link>
      </div>
    </main>
  );
}
