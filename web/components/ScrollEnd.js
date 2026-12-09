'use client';
import { useEffect, useRef } from 'react';

// Keeps a conversation scrolled to its newest message: on open, and when a new one arrives.
export default function ScrollEnd({ count }) {
  const ref = useRef(/** @type {HTMLSpanElement | null} */ (null));
  useEffect(() => {
    ref.current?.parentElement?.scrollTo({ top: 1e9 });
  }, [count]);
  return <span ref={ref} />;
}
