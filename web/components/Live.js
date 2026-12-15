'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Keeps the page current without a manual refresh: it re-reads the page's data in place, so
// anything you are typing stays as it is. The Texts page checks every 10 seconds, so a reply shows
// up quickly; other pages every 30. Nothing is re-read while the tab is hidden or after 10 minutes
// with no mouse, touch or key use; the page catches up the moment you come back. Each re-read goes
// to the database, and every 5 seconds all day used up its monthly data transfer (2026-12-10).
const IDLE_MS = 10 * 60 * 1000;

export default function Live() {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    // Not the sign-in page, and not /admin: each status check reads the database, asks Twilio and
    // the order site, so it runs only when the page is opened or "Check again" is pressed.
    // Nor Interested, never bought: a lead gets there after days of quiet, so opening it is enough.
    // Nor Training: he reads and types there, and a new bot reply can wait until he saves.
    // Nor Can't text: a list of leads to look through, which changes only when a number is checked.
    if (path === '/login' || path.startsWith('/admin') || path === '/closer' || path === '/training' || path === '/cant-text' || path === '/hand-test') return;
    const seconds = path.startsWith('/texts') ? 10 : 30;
    let lastUse = Date.now();
    let idle = false;
    const visible = () => document.visibilityState === 'visible';
    const tick = () => {
      if (!visible()) return;
      if (Date.now() - lastUse > IDLE_MS) {
        idle = true;
        return;
      }
      router.refresh();
    };
    const used = () => {
      lastUse = Date.now();
      if (idle) {
        idle = false;
        router.refresh();
      }
    };
    const shown = () => {
      if (visible()) used();
    };
    const id = setInterval(tick, seconds * 1000);
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];
    for (const e of events) window.addEventListener(e, used, { passive: true });
    document.addEventListener('visibilitychange', shown);
    return () => {
      clearInterval(id);
      for (const e of events) window.removeEventListener(e, used);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [router, path]);
  return null;
}
