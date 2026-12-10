'use client';
import { useEffect, useRef, useState } from 'react';

// The remade flyer (step 2). It is HTML written by Claude, so it runs in a sandboxed frame with no
// access to this site, its cookies or the database. It is fetched from /api/flyer/<ref> only once
// its folded section is opened (it carries its photo inside it, so it is large).
/** @param {{ src: string, name: string }} props */
export default function Flyer({ src, name }) {
  const box = useRef(/** @type {HTMLDivElement | null} */ (null));
  const [show, setShow] = useState(false);
  useEffect(() => {
    const details = box.current?.closest('details');
    if (!details) return setShow(true);
    const check = () => details.open && setShow(true);
    check();
    details.addEventListener('toggle', check);
    return () => details.removeEventListener('toggle', check);
  }, []);
  const download = async () => {
    const res = await fetch(src);
    if (!res.ok) return;
    const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-flyer.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div ref={box}>
      <div className="flyerbox">{show && <iframe title="Remade flyer" sandbox="allow-scripts" src={src} />}</div>
      <div className="row">
        <button type="button" className="btn" onClick={download}>
          Download
        </button>
      </div>
    </div>
  );
}
