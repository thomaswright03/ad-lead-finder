'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

// Light or dark, picked in the side menu. "Auto" follows the phone or computer's own setting.
// The pick is kept in a cookie; app/layout.js sets it before the page paints, so there is no flash.
const NEXT = { auto: 'light', light: 'dark', dark: 'auto' };
const LABEL = { auto: 'Theme: Auto', light: 'Theme: Light', dark: 'Theme: Dark' };
// The phone's own bars (address bar, status bar) match the page: app/layout.js gives the colours for
// "auto"; a pick here overrides them. The same two colours as --bg in app/revamp.css.
const BAR = { light: '#f3f4f8', dark: '#090b10' };
function barColour(t) {
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const own = /dark/.test(m.getAttribute('media') || '') ? BAR.dark : BAR.light;
    m.setAttribute('content', t === 'auto' ? own : BAR[t]);
  }
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState('auto');
  useEffect(() => {
    const t = document.documentElement.dataset.theme;
    if (t === 'light' || t === 'dark') {
      setTheme(t);
      barColour(t);
    }
  }, []);
  const apply = (t) => {
    if (t === 'auto') {
      delete document.documentElement.dataset.theme;
      document.cookie = 'theme=; path=/; max-age=0; samesite=lax';
    } else {
      document.documentElement.dataset.theme = t;
      document.cookie = `theme=${t}; path=/; max-age=31536000; samesite=lax`;
    }
    barColour(t);
    setTheme(t);
  };
  // The new colours open in a circle from the button (app/revamp.css, "theme-open"), where the
  // browser can do that and the device has not asked for less motion; otherwise they just change.
  const pick = (e) => {
    const t = NEXT[theme];
    const root = document.documentElement;
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply(t);
    const box = e.currentTarget.getBoundingClientRect();
    root.style.setProperty('--tx', `${Math.round(box.left + 20)}px`);
    root.style.setProperty('--ty', `${Math.round(box.top + box.height / 2)}px`);
    root.classList.add('theme-vt');
    const done = () => root.classList.remove('theme-vt');
    document.startViewTransition(() => flushSync(() => apply(t))).finished.then(done, done);
    return undefined;
  };
  return (
    <div className="side-theme">
      <button type="button" className="side-link" onClick={pick} title={`${LABEL[theme]}. Click for ${NEXT[theme]}.`} aria-label={`${LABEL[theme]}. Switch to ${NEXT[theme]}.`}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          {theme === 'dark' ? (
            <path d="M11.5 8.6A5 5 0 0 1 5.4 2.5a5 5 0 1 0 6.1 6.1Z" fill="currentColor" />
          ) : theme === 'light' ? (
            <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <circle cx="7" cy="7" r="2.6" />
              <path d="M7 1v1.4M7 11.6V13M1 7h1.4M11.6 7H13M2.8 2.8l1 1M10.2 10.2l1 1M2.8 11.2l1-1M10.2 3.8l1-1" />
            </g>
          ) : (
            <g>
              <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M7 1.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor" />
            </g>
          )}
        </svg>
        <span className="side-name">{LABEL[theme]}</span>
      </button>
    </div>
  );
}
