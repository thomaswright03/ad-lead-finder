'use client';

import Link from 'next/link';
import { useState } from 'react';

// The frame of the side menu: it folds to a narrow rail on a computer (remembered in a cookie, so
// the next page opens the same way) and slides in over the page on a phone. What is inside it is
// made on the server (components/Nav.js).
export default function SideShell({ startClosed, children }) {
  const [closed, setClosed] = useState(Boolean(startClosed));
  const [open, setOpen] = useState(false);
  const fold = () => {
    document.cookie = `side=${closed ? 'open' : 'closed'}; path=/; max-age=31536000; samesite=lax`;
    setClosed(!closed);
  };
  return (
    <>
      <button type="button" className="side-menu" onClick={() => setOpen(true)} aria-label="Open the menu">
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
      </button>
      {open && <div className="side-shade" onClick={() => setOpen(false)} />}
      <aside className={`side${closed ? ' closed' : ''}${open ? ' open' : ''}`} onClick={(e) => e.target.closest('a') && setOpen(false)}>
        <div className="side-top">
          <Link href="/" className="brand">Lead calls</Link>
          <button type="button" className="side-toggle" onClick={fold} aria-expanded={!closed} aria-label={closed ? 'Open the side menu' : 'Fold the side menu'}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M8.5 2.5 4 7l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
