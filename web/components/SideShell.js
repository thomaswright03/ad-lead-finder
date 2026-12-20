'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

// The frame of the side menu: it folds to a narrow rail on a computer (remembered in a cookie, so
// the next page opens the same way) and slides in over the page on a phone. What is inside it is
// made on the server (components/Nav.js).
/** @param {{ startClosed?: boolean, children?: import('react').ReactNode }} props */
export default function SideShell({ startClosed, children }) {
  const [closed, setClosed] = useState(Boolean(startClosed));
  const [open, setOpen] = useState(false);
  const menuButton = useRef(/** @type {HTMLButtonElement | null} */ (null));
  // On a phone the menu lies over the page: Escape closes it, and focus goes back to the menu button.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  // The Get Started tour (components/Tour.js) opens and closes the menu on a phone, to show what is in it.
  useEffect(() => {
    const show = () => setOpen(true);
    const hide = () => setOpen(false);
    window.addEventListener('side:open', show);
    window.addEventListener('side:close', hide);
    return () => {
      window.removeEventListener('side:open', show);
      window.removeEventListener('side:close', hide);
    };
  }, []);
  const fold = () => {
    document.cookie = `side=${closed ? 'open' : 'closed'}; path=/; max-age=31536000; samesite=lax`;
    setClosed(!closed);
  };
  return (
    <>
      <button type="button" ref={menuButton} className="side-menu" onClick={() => setOpen(true)} aria-label="Open the menu" aria-expanded={open}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      {open && <div className="side-shade" onClick={() => setOpen(false)} />}
      <aside className={`side${closed ? ' closed' : ''}${open ? ' open' : ''}`} onClick={(e) => /** @type {HTMLElement} */ (e.target).closest('a') && setOpen(false)}>
        <div className="side-top">
          <Link prefetch={false} href="/" className="brand">
            Lead calls
          </Link>
          <button type="button" className="side-toggle" onClick={fold} aria-expanded={!closed} aria-label={closed ? 'Open the side menu' : 'Fold the side menu'}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M8.5 2.5 4 7l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
