'use client';
import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

// Surfaces that light up softly where the pointer is, and buttons that ripple where they are pressed.
const LIT = '.card, .tiles div, .rs-kpi, .rs-money, .cc-big, .cc-sub, .list li, .pane, .chip, .alert-chip';
const PRESS = '.btn, .callbtn, .cc-big, .cc-sub, .chip, .alert-chip';
// Headline numbers that roll up from zero when a page opens, and long page intros that fold to one line.
const NUMBERS = '.tiles b, .rs-kpi b, .rs-money b, .funnel-n, .dnc-stats b, .cs-big';
const INTROS = 'main h1 + p.muted, main .rs-top p.muted, main .pagehead + p.muted';
const PLAIN_NUMBER = /^(\$?)(\d[\d,]*)(\.\d+)?(%?)$/;

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The taps that count as a win: they get a burst of colour and today's count.
const WINS = { interested: 'Interested', buy_now: 'Order taken', sold: 'Sold', mockup_sent: 'Examples sent' };
const COLORS = ['var(--accent)', 'var(--accent-2)', 'var(--call)', 'var(--call-2)', '#f5b83d', '#ff7a90'];

/** Wins tapped on this device today (kept in the browser; it is encouragement, not a record). */
function winToday() {
  const day = new Date().toDateString();
  let n = 1;
  try {
    const was = JSON.parse(localStorage.getItem('wins') || 'null');
    if (was && was.day === day) n = Number(was.n) + 1 || 1;
    localStorage.setItem('wins', JSON.stringify({ day, n }));
  } catch {
    // Private browsing: the count simply starts over.
  }
  return n;
}

/** A burst of small coloured pieces from where the button was, and a line that says what was won. */
function celebrate(/** @type {string} */ label, /** @type {number | null} */ x, /** @type {number | null} */ y) {
  const n = winToday();
  const box = document.createElement('div');
  box.className = 'fx-win';
  box.setAttribute('aria-hidden', 'true');
  if (!calm()) {
    const cx = x ?? window.innerWidth / 2;
    const cy = y ?? window.innerHeight / 2;
    for (let k = 0; k < 44; k++) {
      const bit = document.createElement('i');
      const a = (k / 44) * Math.PI * 2 + Math.random() * 0.4;
      const far = 90 + Math.random() * 190;
      bit.style.cssText = `left:${cx}px;top:${cy}px;background:${COLORS[k % COLORS.length]};--dx:${Math.cos(a) * far}px;--dy:${Math.sin(a) * far - 60}px;--r:${Math.random() * 720 - 360}deg;animation-delay:${Math.random() * 90}ms;${k % 3 ? '' : 'border-radius:50%;'}`;
      box.appendChild(bit);
    }
  }
  const toast = document.createElement('p');
  toast.textContent = `${label}. ${n === 1 ? 'First one today' : `${n} today`}`;
  box.appendChild(toast);
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 2600);
}

/** Roll one number up to the value it already shows. The real value is put back at the end, always. */
function roll(/** @type {HTMLElement} */ el, /** @type {number} */ delay) {
  const text = (el.textContent || '').trim();
  const m = PLAIN_NUMBER.exec(text);
  if (!m || el.children.length || el.dataset.rolled === text) return;
  const end = Number(`${m[2].replace(/,/g, '')}${m[3] || ''}`);
  if (!end) return;
  el.dataset.rolled = text;
  const places = m[3] ? m[3].length - 1 : 0;
  const t0 = performance.now() + delay;
  const ms = 900;
  const step = (/** @type {number} */ now) => {
    if (!el.isConnected || el.dataset.rolled !== text) return;
    const p = Math.min(1, Math.max(0, (now - t0) / ms));
    if (p >= 1) {
      el.textContent = text;
      return;
    }
    const v = end * (1 - (1 - p) ** 4);
    el.textContent = `${m[1]}${v.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })}${m[4]}`;
    requestAnimationFrame(step);
  };
  el.textContent = `${m[1]}${(0).toFixed(places)}${m[4]}`;
  requestAnimationFrame(step);
}

/** A long intro folds to one line that opens when tapped (the words stay in the page for a screen reader). */
function foldIntros() {
  document.querySelectorAll(INTROS).forEach((p) => {
    if (!(p instanceof HTMLElement) || (p.textContent || '').length < 110 || p.classList.contains('lede')) return;
    p.classList.add('lede');
    p.tabIndex = 0;
    p.setAttribute('role', 'button');
    p.setAttribute('aria-expanded', 'false');
    p.title = 'Show the full explanation';
  });
}

/**
 * Small touches of motion for the whole app, from one pair of listeners (no work per element):
 * a glow that follows the pointer across cards and rows, and a ripple from the point a button is
 * pressed. Nothing runs when the device asks for less motion, or on touch for the glow.
 */
export default function Fx() {
  const path = usePathname();
  const query = String(useSearchParams());

  // Each time a page opens: its headline numbers roll up, and a long intro folds to one line
  // that opens when tapped (the words stay in the page, so a screen reader still reads them all).
  useEffect(() => {
    foldIntros();
    if (calm()) return;
    document.querySelectorAll(NUMBERS).forEach((el, k) => el instanceof HTMLElement && roll(el, Math.min(k, 8) * 70 + 250));
  }, [path, query]);

  // A page can also change without its address changing (Payouts after it is unlocked): fold what arrives then too.
  useEffect(() => {
    let frame = 0;
    const seen = new MutationObserver(() => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          foldIntros();
        });
    });
    seen.observe(document.body, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const fold = (/** @type {Event} */ e) => {
      if (!(e.target instanceof Element) || e.target.closest('a')) return;
      if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
      const p = e.target.closest('.lede');
      if (!p) return;
      if (e instanceof KeyboardEvent) e.preventDefault();
      p.setAttribute('aria-expanded', String(p.classList.toggle('open')));
    };
    document.addEventListener('click', fold);
    document.addEventListener('keydown', fold);
    return () => {
      document.removeEventListener('click', fold);
      document.removeEventListener('keydown', fold);
    };
  }, []);

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    /** @type {PointerEvent | null} */
    let last = null;
    const move = (/** @type {PointerEvent} */ e) => {
      if (still.matches || e.pointerType !== 'mouse') return;
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const el = last && last.target instanceof Element ? last.target.closest(LIT) : null;
        if (!(el instanceof HTMLElement) || !last) return;
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${last.clientX - r.left}px`);
        el.style.setProperty('--my', `${last.clientY - r.top}px`);
      });
    };
    const press = (/** @type {PointerEvent} */ e) => {
      if (still.matches || !(e.target instanceof Element)) return;
      const el = e.target.closest(PRESS);
      if (!(el instanceof HTMLElement) || el.matches(':disabled')) return;
      const r = el.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 2.2;
      const dot = document.createElement('span');
      dot.className = 'ripple';
      dot.setAttribute('aria-hidden', 'true');
      dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
      el.appendChild(dot);
      dot.addEventListener('animationend', () => dot.remove(), { once: true });
      setTimeout(() => dot.remove(), 1200);
    };
    // A call was logged (components/CallOutcome.js, BuyNow.js): the ring pulses; a win gets its burst.
    const logged = (/** @type {Event} */ e) => {
      const d = e instanceof CustomEvent ? e.detail || {} : {};
      const ring = document.querySelector('.progress.ring');
      if (ring && !still.matches && d.key !== 'note') {
        ring.classList.remove('pulse');
        void (/** @type {HTMLElement} */ (ring).offsetWidth);
        ring.classList.add('pulse');
      }
      const label = WINS[/** @type {keyof typeof WINS} */ (d.key)];
      if (label) celebrate(label, d.x ?? null, d.y ?? null);
    };
    window.addEventListener('fx:logged', logged);
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerdown', press, { passive: true });
    return () => {
      window.removeEventListener('fx:logged', logged);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerdown', press);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
