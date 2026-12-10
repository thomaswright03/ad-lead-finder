'use client';
import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

// Surfaces that light up softly where the pointer is, and buttons that ripple where they are pressed.
const LIT = '.card, .tiles div, .rs-kpi, .rs-money, .cc-big, .cc-sub, .list li, .pane, .chip, .alert-chip';
const PRESS = '.btn, .callbtn, .cc-big, .cc-sub, .chip, .alert-chip';
// Headline numbers that roll up from zero when a page opens, and long page intros that fold to one line.
const NUMBERS = '.tiles b, .rs-kpi b, .rs-money b, .funnel-n, .dnc-stats b, .cs-big';
const INTROS = 'main h1 + p.muted, main .rs-top p.muted';
const PLAIN_NUMBER = /^(\$?)(\d[\d,]*)(\.\d+)?(%?)$/;

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
    document.querySelectorAll(INTROS).forEach((p) => {
      if (!(p instanceof HTMLElement) || (p.textContent || '').length < 110 || p.classList.contains('lede')) return;
      p.classList.add('lede');
      p.tabIndex = 0;
      p.setAttribute('role', 'button');
      p.setAttribute('aria-expanded', 'false');
      p.title = 'Show the full explanation';
    });
    if (calm()) return;
    document.querySelectorAll(NUMBERS).forEach((el, k) => el instanceof HTMLElement && roll(el, Math.min(k, 8) * 70 + 250));
  }, [path, query]);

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
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerdown', press, { passive: true });
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerdown', press);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
