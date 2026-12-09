'use client';
import { useEffect, useRef, useState } from 'react';

// Facebook's image links expire after a while, so fall back to the Ad Library link.
export default function AdImage({ src, href }) {
  const [broken, setBroken] = useState(false);
  const ref = useRef(/** @type {HTMLImageElement | null} */ (null));
  useEffect(() => {
    // The image may have failed before the page became interactive.
    if (ref.current?.complete && ref.current.naturalWidth === 0) setBroken(true);
  }, []);
  if (!src || broken) {
    return (
      <a className="adimg missing" href={href} target="_blank" rel="noreferrer">
        Open the ad in the Ad Library
      </a>
    );
  }
  return (
    <a className="adimg" href={href} target="_blank" rel="noreferrer">
      <img ref={ref} src={src} alt="The ad" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    </a>
  );
}
