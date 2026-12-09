'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

// What the eye sees between two pages. A tap on a link draws a line across the top at once; if the
// next page is not there within a moment, the old page blurs away under a grey outline of the new
// one (the side menu stays where it is). Both go the instant the address changes. Only looks:
// nothing here delays or changes the navigation itself.
const WAIT_MS = 140; // faster pages than this never show the outline, so it cannot flicker
const GIVE_UP_MS = 6000; // a link that turned out to be a download: do not leave the outline up
const NO_MENU = /^\/(login|admin|join)(\/|$)/;
const shapeOf = (path) =>
  path.startsWith('/texts') ? 'inbox' : path === '/' || path === '/messages' ? 'lead' : /^\/(report|payouts|dnc|settings|bot)/.test(path) ? 'tiles' : 'list';

/** @param {{ w: number | string, h?: number }} props */
const Line = ({ w, h }) => <i className="sk" style={{ width: w, height: h }} />;
const Row = () => (
  <div className="navsk-row">
    <i className="sk round" style={{ width: 36, height: 36 }} />
    <span>
      <Line w="46%" />
      <Line w="72%" h={11} />
    </span>
  </div>
);

/** @param {{ shape: string }} props */
function Outline({ shape }) {
  return (
    <div className={`navsk ${shape}`}>
      <div className="navsk-head">
        <Line w={110} h={18} />
        <Line w={84} />
        <Line w={84} />
        <Line w={84} />
      </div>
      {shape === 'inbox' ? (
        <div className="navsk-body">
          <div className="navsk-card">
            <Line w="40%" h={22} />
            <Line w="100%" h={40} />
            <Row />
            <Row />
            <Row />
            <Row />
            <Row />
          </div>
          <div className="navsk-card">
            <Row />
            <Line w="55%" h={38} />
            <Line w="42%" h={38} />
            <Line w="60%" h={38} />
          </div>
          <div className="navsk-card">
            <Row />
            <Line w="80%" />
            <Line w="60%" />
            <Line w="70%" />
          </div>
        </div>
      ) : (
        <div className="navsk-body">
          <Line w="38%" h={34} />
          <Line w="62%" />
          {shape === 'tiles' && (
            <div className="navsk-tiles">
              {[0, 1, 2, 3].map((n) => (
                <div key={n} className="navsk-card">
                  <Line w="50%" h={26} />
                  <Line w="80%" h={11} />
                </div>
              ))}
            </div>
          )}
          {shape === 'lead' && (
            <div className="navsk-card">
              <Line w="48%" h={26} />
              <Line w="28%" />
              <Line w="56%" h={62} />
              <Line w="100%" h={88} />
            </div>
          )}
          <div className="navsk-card">
            <Row />
            <Row />
            <Row />
            {shape === 'list' && (
              <>
                <Row />
                <Row />
                <Row />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function RouteFx() {
  const here = `${usePathname()}?${useSearchParams()}`;
  const [nav, setNav] = useState(/** @type {{ from: string, shape: string | null, outline: boolean } | null} */ (null));
  const timers = useRef(/** @type {ReturnType<typeof setTimeout>[]} */ ([]));
  const hereRef = useRef(here);
  useEffect(() => {
    hereRef.current = here;
  }, [here]);
  useEffect(() => {
    const stop = () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
    /** @param {MouseEvent} e */
    const onClick = (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = /** @type {HTMLAnchorElement | null} */ (/** @type {Element} */ (e.target).closest?.('a[href]'));
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || to.pathname.startsWith('/api/')) return;
      if (to.pathname === location.pathname && to.search === location.search) return;
      stop();
      // The link shows it was tapped straight away, before the server has answered.
      document.querySelectorAll('a[data-pending]').forEach((el) => el.removeAttribute('data-pending'));
      a.setAttribute('data-pending', '');
      const menu = !NO_MENU.test(to.pathname) && !NO_MENU.test(location.pathname);
      setNav({ from: hereRef.current, shape: menu ? shapeOf(to.pathname) : null, outline: false });
      timers.current = [
        setTimeout(() => setNav((n) => n && { ...n, outline: true }), WAIT_MS),
        setTimeout(() => {
          setNav(null);
          a.removeAttribute('data-pending');
        }, GIVE_UP_MS),
      ];
    };
    document.addEventListener('click', onClick, true);
    return () => {
      stop();
      document.removeEventListener('click', onClick, true);
    };
  }, []);
  // Still on the page the tap came from? Then the next one is on its way.
  if (!nav || nav.from !== here) return null;
  return (
    <div aria-hidden="true">
      <div className="navline" />
      {nav.outline && nav.shape && <Outline shape={nav.shape} />}
    </div>
  );
}
