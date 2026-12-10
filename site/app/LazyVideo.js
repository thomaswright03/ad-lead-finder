'use client';

import { useEffect, useRef, useState } from 'react';

// The animated example is 1.6 MB, so it only loads when it is about to scroll into view. Until
// then the poster (the finished flyer) shows in its place. The clip builds the flyer up over about
// 4.5 seconds, so a plain loop spends most of its time half-built. Instead it plays from the start
// each time it scrolls into view, then holds the finished flyer for HOLD_MS before playing again.
// With reduced motion it never plays by itself: the finished poster shows, with controls to play it.
const HOLD_MS = 4000;

/** @param {{ src: string, poster: string, label: string }} props */
export default function LazyVideo({ src, poster, label }) {
  const ref = useRef(/** @type {HTMLVideoElement | null} */ (null));
  const [near, setNear] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const q = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!q) return;
    setStill(q.matches);
    const on = () => setStill(q.matches);
    q.addEventListener?.('change', on);
    return () => q.removeEventListener?.('change', on);
  }, []);

  // Load it once it is near the screen.
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && (setNear(true), watch.disconnect()), { rootMargin: '300px' });
    watch.observe(el);
    return () => watch.disconnect();
  }, [near]);

  // Play from the start when it comes into view, pause when it leaves, hold the last frame between plays.
  useEffect(() => {
    const el = ref.current;
    if (!el || !near || still) return;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    let visible = false;
    const play = () => {
      clearTimeout(timer);
      if (!visible) return;
      el.currentTime = 0;
      el.play()?.catch?.(() => {});
    };
    const ended = () => {
      clearTimeout(timer);
      timer = setTimeout(play, HOLD_MS);
    };
    el.addEventListener('ended', ended);
    const watch =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (seen) => {
              const now = seen.some((s) => s.isIntersecting);
              if (now && !visible) {
                visible = true;
                play();
              } else if (!now && visible) {
                visible = false;
                clearTimeout(timer);
                el.pause();
              }
            },
            { threshold: 0.5 },
          );
    if (watch) watch.observe(el);
    else {
      visible = true;
      play();
    }
    return () => {
      clearTimeout(timer);
      el.removeEventListener('ended', ended);
      watch?.disconnect();
    };
  }, [near, still]);

  return (
    <video
      ref={ref}
      src={near ? src : undefined}
      poster={poster}
      preload={still ? 'none' : 'auto'}
      controls={still}
      muted
      playsInline
      width="720"
      height="1280"
      aria-label={label}
    />
  );
}
