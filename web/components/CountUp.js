'use client';
import { useEffect, useRef, useState } from 'react';

const still = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A number that counts to its new value instead of jumping (about a quarter of a second).
 * The first paint shows the real number, so nothing is hidden before the script runs, and with
 * reduced motion the number simply changes.
 * @param {{ value: number, className?: string }} props
 */
export default function CountUp({ value, className }) {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const start = last.current;
    last.current = value;
    if (start === value || still()) {
      setShown(value);
      return;
    }
    const t0 = performance.now();
    const ms = 260;
    let frame = 0;
    const step = (/** @type {number} */ now) => {
      const p = Math.min(1, (now - t0) / ms);
      const eased = 1 - (1 - p) ** 3;
      setShown(Math.round(start + (value - start) * eased));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <b className={className} aria-live="polite">
      {shown}
    </b>
  );
}
