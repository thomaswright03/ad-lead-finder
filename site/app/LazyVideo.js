'use client';

import { useEffect, useRef, useState } from 'react';

// The animated example is 1.6 MB, so it only loads when it is about to scroll
// into view. Until then the poster picture shows in its place.
export default function LazyVideo({ src, poster, label }) {
  const ref = useRef(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((s) => s.isIntersecting)) {
          setNear(true);
          watch.disconnect();
        }
      },
      { rootMargin: '300px' },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [near]);

  return <video ref={ref} src={near ? src : undefined} poster={poster} preload="none" autoPlay={near} loop muted playsInline width="720" height="1280" aria-label={label} />;
}
