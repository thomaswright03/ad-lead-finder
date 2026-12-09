'use client';
import Link from 'next/link';
import { useEffect } from 'react';

// Shown when a page fails to load. Plain words only: the technical error goes to the log.
export default function Error({ error, reset }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main" tabIndex={-1} className="wrap oops">
      <p className="code">Something went wrong</p>
      <h1>This page didn&apos;t load.</h1>
      <p>Please try again in a moment. If you were placing an order, you have not been charged unless you reached the card payment page and finished it.</p>
      <div className="cta">
        <button className="btn" onClick={() => reset()}>
          Try again
        </button>
        <Link href="/" className="btn ghost">
          Go to the home page
        </Link>
      </div>
    </main>
  );
}
