'use client';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';

// The order inbox copy of web/components/TypeSearch.js. Search as you type (Thomas, 2026-12-17): put inside a search form, it filters the list a short
// moment after the last key, with no Enter. The page is read again once per pause in typing, never
// per key (each read goes to the database), and the box keeps its focus and what is typed.
// Enter still works, and a filter (a select) in the same form applies when it is changed.
export const TYPE_PAUSE_MS = 450;

export default function TypeSearch() {
  const mark = useRef(/** @type {HTMLSpanElement | null} */ (null));
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const form = mark.current?.closest('form');
    if (!form) return undefined;
    let timer = 0;
    let last = new URLSearchParams(window.location.search).get('q') || '';
    const go = (force = false) => {
      const p = new URLSearchParams();
      for (const [k, v] of new FormData(form)) if (typeof v === 'string' && v.trim()) p.set(k, v.trim());
      const q = p.get('q') || '';
      if (q === last && !force) return;
      last = q;
      router.replace(`${path}${p.size ? `?${p}` : ''}`, { scroll: false });
    };
    const typed = (/** @type {Event} */ e) => {
      const el = /** @type {HTMLInputElement} */ (e.target);
      if (el?.name !== 'q') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => go(), TYPE_PAUSE_MS);
    };
    const picked = (/** @type {Event} */ e) => {
      if (/** @type {HTMLElement} */ (e.target)?.tagName !== 'SELECT') return;
      window.clearTimeout(timer);
      go(true);
    };
    form.addEventListener('input', typed);
    form.addEventListener('change', picked);
    return () => {
      window.clearTimeout(timer);
      form.removeEventListener('input', typed);
      form.removeEventListener('change', picked);
    };
  }, [router, path]);
  return <span ref={mark} hidden />;
}
