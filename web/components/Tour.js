'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { tourSeenAction } from '@/lib/tourActions';

// The Get Started help that comes to you (lib/tourWords.js has the words):
//  - the welcome: one card on a person's first visit, saying what the app is for,
//  - the tour: a walk through Call today (a partner's: My work), lighting up one real part of the page at a time.
// Both show once per person (lib/tour.js), and the Get Started page plays them again: it links to
// "/start?welcome=1" or "/?tour=1" (a partner: "/work?tour=1"). Keys: Esc skips, the arrow keys go back and forward, Tab stays in the tip.

const PHONE = '(max-width: 860px)'; // the width where the side menu slides in over the page (app/globals.css)
/** @type {Record<string, string>} */
const ICONS = {
  phone:
    'M6.6 3.5c.5-.5 1.3-.5 1.7.1l1.6 2.4c.3.5.2 1.1-.2 1.5l-1 1c.9 1.7 2.3 3.1 4 4l1-1c.4-.4 1-.5 1.5-.2l2.4 1.6c.6.4.6 1.2.1 1.7l-1.1 1.1c-.9.9-2.3 1.2-3.5.7-4.2-1.8-7.6-5.2-9.4-9.4-.5-1.2-.2-2.6.7-3.5z',
  chat: 'M4 5.5C4 4.7 4.7 4 5.5 4h9c.8 0 1.5.7 1.5 1.5v6c0 .8-.7 1.5-1.5 1.5H9l-3.5 3v-3h0c-.8 0-1.5-.7-1.5-1.5z',
  money: 'M3.5 6h13v8h-13zM10 8.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM5.5 8v4M14.5 8v4',
};

const side = (/** @type {boolean} */ open) => window.dispatchEvent(new Event(open ? 'side:open' : 'side:close'));
const narrow = () => matchMedia(PHONE).matches;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Keeps Tab and Shift+Tab inside `box`. */
function trapTab(/** @type {KeyboardEvent} */ e, /** @type {HTMLElement | null} */ box) {
  const all = box ? [...box.querySelectorAll('button, a[href]')] : [];
  if (!all.length) return;
  const [first, last] = [all[0], all[all.length - 1]];
  const at = document.activeElement;
  if (e.shiftKey && (at === first || !box?.contains(at))) {
    e.preventDefault();
    /** @type {HTMLElement} */ (last).focus();
  } else if (!e.shiftKey && (at === last || !box?.contains(at))) {
    e.preventDefault();
    /** @type {HTMLElement} */ (first).focus();
  }
}

/**
 * @param {{
 *   state: 'due' | 'seen' | 'skip',
 *   cookieKey: string,
 *   home: string,
 *   welcome: { title: string, line: string, things: { icon: string, text: string }[] },
 *   steps: { sel: string, title: string, text: string, side?: boolean }[],
 * }} props
 */
export default function Tour({ state, cookieKey, home, welcome, steps }) {
  const router = useRouter();
  const path = usePathname();
  const [mode, setMode] = useState(/** @type {'' | 'welcome' | 'tour'} */ (''));
  const [live, setLive] = useState(/** @type {typeof steps} */ ([]));
  const [at, setAt] = useState(0);
  const [box, setBox] = useState(/** @type {null | { top: number, left: number, width: number, height: number }} */ (null));
  const [tipAt, setTipAt] = useState(/** @type {import('react').CSSProperties} */ ({}));
  const tip = useRef(/** @type {HTMLDivElement | null} */ (null));
  const back = useRef(/** @type {Element | null} */ (null));
  const saved = useRef(false);

  // Seen on another browser: remember it here too, so the next pages do not ask the database again.
  useEffect(() => {
    if (state === 'seen' && cookieKey) document.cookie = `tour=${encodeURIComponent(cookieKey)}; path=/; max-age=31536000; samesite=lax`;
  }, [state, cookieKey]);

  const startTour = useCallback(() => {
    const found = steps.filter((s) => document.querySelector(s.sel));
    if (!found.length) return setMode('');
    setLive(found);
    setAt(0);
    setMode('tour');
    return undefined;
  }, [steps]);

  // What to open: "?tour=1" or "?welcome=1" from the Get Started page, or the welcome on a first visit.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const asked = q.get('tour') ? 'tour' : q.get('welcome') ? 'welcome' : '';
    if (asked) {
      q.delete('tour');
      q.delete('welcome');
      const rest = q.toString();
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    }
    back.current = document.activeElement;
    if (asked === 'tour') startTour();
    else if (asked === 'welcome' || state === 'due') setMode('welcome');
    // Only when the page first opens: the page refreshes itself every few seconds (components/Live.js).
  }, []);

  /** The welcome was closed one way or another: never shown by itself again. */
  const remember = () => {
    if (saved.current || state !== 'due') return;
    saved.current = true;
    tourSeenAction().catch(() => {});
  };

  const close = useCallback(() => {
    setMode('');
    setBox(null);
    if (narrow()) side(false);
    const el = back.current instanceof HTMLElement && back.current.isConnected ? back.current : document.getElementById('main');
    el?.focus({ preventScroll: true });
  }, []);

  const showMeAround = () => {
    remember();
    if (path === home) startTour();
    else {
      setMode('');
      router.push(`${home}?tour=1`);
    }
  };

  // Light up this step's part of the page and put the tip beside it.
  const step = mode === 'tour' ? live[at] : null;
  const place = useCallback(() => {
    if (!step) return;
    const el = document.querySelector(step.sel);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 6;
    const top = Math.max(r.top - pad, 4);
    const left = Math.max(r.left - pad, 4);
    const bottom = Math.min(r.bottom + pad, vh - 4);
    const right = Math.min(r.right + pad, vw - 4);
    setBox({ top, left, width: Math.max(right - left, 0), height: Math.max(bottom - top, 0) });
    const t = tip.current?.getBoundingClientRect();
    const tw = t?.width || 340;
    const th = t?.height || 200;
    const gap = 14;
    // A phone: the tip sits along the bottom, or the top when the lit part is low on the screen.
    if (vw < 640) {
      setTipAt((top + bottom) / 2 > vh / 2 ? { top: 12, left: 12, right: 12 } : { bottom: 12, left: 12, right: 12 });
      return;
    }
    const clampX = (/** @type {number} */ x) => Math.min(Math.max(x, 12), vw - tw - 12);
    const clampY = (/** @type {number} */ y) => Math.min(Math.max(y, 12), vh - th - 12);
    if (step.side && right + gap + tw < vw) setTipAt({ top: clampY(top), left: right + gap });
    else if (bottom + gap + th < vh) setTipAt({ top: bottom + gap, left: clampX(left) });
    else if (top - gap - th > 0) setTipAt({ top: top - gap - th, left: clampX(left) });
    else setTipAt({ bottom: 16, left: clampX(vw / 2 - tw / 2) });
  }, [step]);

  // On each step: open or close the phone's side menu, bring the part into view, then measure.
  useLayoutEffect(() => {
    if (!step) return undefined;
    const el = document.querySelector(step.sel);
    if (narrow()) side(Boolean(step.side));
    const wait = narrow() && step.side ? 260 : 0;
    const go = setTimeout(() => {
      el?.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
      place();
    }, wait);
    const again = setTimeout(place, wait + (calm() ? 30 : 420));
    const first = tip.current?.querySelector('button.primary');
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
    return () => {
      clearTimeout(go);
      clearTimeout(again);
    };
  }, [step, place]);

  useEffect(() => {
    if (!step) return undefined;
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [step, place]);

  const next = useCallback(() => (at + 1 < live.length ? setAt(at + 1) : close()), [at, live.length, close]);
  const prev = useCallback(() => setAt((a) => Math.max(a - 1, 0)), []);

  // Keys, caught before the page's own (Call today's A and D keys, the menu's Esc), which they never reach.
  useEffect(() => {
    if (!mode) return undefined;
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mode === 'welcome') remember();
        close();
      } else if (e.key === 'Tab') trapTab(e, tip.current);
      else if (mode === 'tour' && e.key === 'ArrowRight') next();
      else if (mode === 'tour' && e.key === 'ArrowLeft') prev();
      // Any other key: the page's own shortcuts wait until the tour or welcome is closed.
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    const b = mode === 'welcome' ? tip.current?.querySelector('button.primary') : null;
    if (b instanceof HTMLElement) b.focus();
  }, [mode]);

  if (mode === 'welcome') {
    return (
      <div className="gs-shade">
        <div ref={tip} className="gs-welcome" role="dialog" aria-modal="true" aria-labelledby="gs-w-title" aria-describedby="gs-w-line">
          <span className="gs-mark" aria-hidden="true" />
          <h2 id="gs-w-title">{welcome.title}</h2>
          <p id="gs-w-line">{welcome.line}</p>
          <ul className="gs-things">
            {welcome.things.map((t) => (
              <li key={t.icon}>
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d={ICONS[t.icon]} />
                </svg>
                {t.text}
              </li>
            ))}
          </ul>
          <div className="gs-actions">
            <button type="button" className="btn primary" onClick={showMeAround}>
              Show me around
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                remember();
                close();
              }}
            >
              Skip
            </button>
          </div>
          <p className="gs-small">
            You can see this again any time from{' '}
            <Link
              prefetch={false}
              href="/start"
              onClick={() => {
                remember();
                setMode('');
              }}
            >
              Get Started
            </Link>{' '}
            in the menu.
          </p>
        </div>
      </div>
    );
  }

  if (mode !== 'tour' || !step) return null;
  const last = at + 1 === live.length;
  return (
    <div className="gs-tour">
      {/* Clicks outside the tip do nothing while the tour is open, so a button is never pressed by accident. */}
      <div className="gs-catch" aria-hidden="true" />
      {box && <div className="gs-hole" aria-hidden="true" style={box} />}
      <div ref={tip} className="gs-tip" role="dialog" aria-modal="true" aria-labelledby="gs-t-title" aria-describedby="gs-t-text" style={tipAt}>
        <p className="gs-count">
          Step {at + 1} of {live.length}
        </p>
        <h2 id="gs-t-title">{step.title}</h2>
        <p id="gs-t-text">{step.text}</p>
        <div className="gs-dots" aria-hidden="true">
          {live.map((s, k) => (
            <i key={k} className={k === at ? 'on' : k < at ? 'done' : ''} />
          ))}
        </div>
        <div className="gs-actions">
          <button type="button" className="link" onClick={close}>
            Skip tour
          </button>
          {at > 0 && (
            <button type="button" className="btn" onClick={prev}>
              Back
            </button>
          )}
          <button type="button" className="btn primary" onClick={next}>
            {last ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
