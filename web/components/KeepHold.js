'use client';
import { useEffect } from 'react';
import { keepHoldAction } from '@/lib/actions';

// Keeps the lead at the top of Call today held for this caller while the page stays open
// (lib/holds.js): without it the hold ran out after HOLD_MINUTES even with the lead still in front
// of them, and the next caller was given the same business (Thomas, 2026-12-10).
/** @param {{ id: number }} props */
export default function KeepHold({ id }) {
  useEffect(() => {
    const t = setInterval(() => keepHoldAction(id).catch(() => {}), 2 * 60 * 1000);
    return () => clearInterval(t);
  }, [id]);
  return null;
}
