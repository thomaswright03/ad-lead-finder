'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

// Re-runs every check once a minute while the page is open and in view.
export default function Refresh({ checkedAt, every = 60 }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [left, setLeft] = useState(every);
  useEffect(() => {
    setLeft(every);
  }, [checkedAt, every]);
  useEffect(() => {
    const t = setInterval(
      () =>
        setLeft((s) => {
          if (s <= 1) {
            // Only while the tab is in view: each check reads the database and asks Stripe and the
            // calling app, so a page left open in a hidden tab does not keep running them.
            if (document.visibilityState === 'visible') start(() => router.refresh());
            return every;
          }
          return s - 1;
        }),
      1000,
    );
    return () => clearInterval(t);
  }, [router, every]);
  const at = new Date(checkedAt).toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return (
    <div className="refresh">
      <span className="muted">{pending ? 'Checking…' : `Checked ${at} · next check in ${left}s`}</span>
      <button type="button" className="btn small ghost" disabled={pending} onClick={() => start(() => router.refresh())}>
        Check now
      </button>
    </div>
  );
}
