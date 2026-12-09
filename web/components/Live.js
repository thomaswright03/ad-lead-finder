'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Keeps the page current without a manual refresh, so a text reply shows up within a few
// seconds. It re-reads the page's data in place: anything you are typing stays as it is.
export default function Live({ seconds = 5 }) {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (path === '/login') return;
    const tick = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    const id = setInterval(tick, seconds * 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [router, path, seconds]);
  return null;
}
