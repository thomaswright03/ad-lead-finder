'use client';

import { useEffect, useRef, useState } from 'react';
import { clockParts, leadsPerClient, PLAN, progress, weekAt } from '@/lib/goalsPlan';

const still = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const words = (/** @type {number} */ n) => Math.round(n).toLocaleString('en-US');
const two = (/** @type {number} */ n) => String(n).padStart(2, '0');

// The chart: three columns on one scale (the tallest week fills the height), a line over their
// tops, and a light that rides the line to the week being shown.
const [W, H, FLOOR, TOP] = [600, 300, 262, 42];
const MOST = Math.max(...PLAN.weeks.map((w) => w.leads));
const COLS = PLAN.weeks.map((w, i) => {
  const h = Math.round(((FLOOR - TOP) * w.leads) / MOST);
  return { x: 40 + i * 180, y: FLOOR - h, h, mid: 120 + i * 180 };
});
const LINE = `M${COLS[0].mid} ${COLS[0].y} C${COLS[0].mid + 70} ${COLS[0].y} ${COLS[1].mid - 70} ${COLS[1].y} ${COLS[1].mid} ${COLS[1].y} S${COLS[2].mid - 70} ${COLS[2].y} ${COLS[2].mid} ${COLS[2].y}`;

/**
 * A goal number that counts up once when the page opens. The real number is in the first paint.
 * @param {{ to: number }} props
 */
function Climb({ to }) {
  const [shown, setShown] = useState(to);
  useEffect(() => {
    if (still()) return undefined;
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const p = Math.max(0, Math.min(1, (now - t0 - 250) / 1700));
      setShown(to * (1 - (1 - p) ** 4));
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [to]);
  return <b>{words(shown)}</b>;
}

const STATE = { hit: 'Hit', missed: 'Missed', on: 'On track', behind: 'Behind', next: 'Not started' };
const pct = (/** @type {number} */ done, /** @type {number} */ target) => `${Math.min(100, Math.round((100 * done) / target))}%`;

/** @param {{ real: { day: string, texted: number[], total: number, clients: number, cap: number } | null }} props What really happened, or null when it could not be read. */
export default function Goals({ real }) {
  const track = real ? progress(real) : null;
  // The viewer's own clock, read once a second after the page opens (null in the first paint, so
  // the server and the browser draw the same thing).
  const [now, setNow] = useState(/** @type {number | null} */ (null));
  const [picked, setPicked] = useState(/** @type {number | null} */ (null));
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const every = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);

  const d = now === null ? null : new Date(now);
  const day = d ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : '';
  // The week comes from the server's Phoenix day when the real counts are there, so the mark and the numbers agree.
  const at = real ? weekAt(real.day) : day ? weekAt(day) : { now: -1, show: -1 };
  const show = picked ?? at.show;
  const [y, m, dd] = PLAN.due;
  const left = now === null ? null : clockParts(new Date(y, m - 1, dd).getTime() - now);
  const over = left !== null && left.days + left.hours + left.min + left.sec === 0;

  // The light glides along the line to the week being shown.
  const line = useRef(/** @type {SVGPathElement | null} */ (null));
  const lamp = useRef(/** @type {SVGCircleElement | null} */ (null));
  const spot = useRef(0);
  useEffect(() => {
    const [path, dot] = [line.current, lamp.current];
    if (!path || !dot || show < 0) return undefined;
    const len = path.getTotalLength();
    const [from, to] = [spot.current, show / (PLAN.weeks.length - 1)];
    const put = (/** @type {number} */ p) => {
      const pt = path.getPointAtLength(len * p);
      dot.setAttribute('cx', String(pt.x));
      dot.setAttribute('cy', String(pt.y));
      spot.current = p;
    };
    if (still()) {
      put(to);
      return undefined;
    }
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const p = Math.max(0, Math.min(1, (t - t0) / 900));
      put(from + (to - from) * (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2));
      if (p < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [show]);

  const per = leadsPerClient();
  return (
    <div className="gl">
      <section className="gl-hero" aria-label={`Goals by ${PLAN.dueWords}`}>
        <div className="gl-goal">
          <small>By {PLAN.dueWords}</small>
          <Climb to={PLAN.leads} />
          <span>leads texted in total</span>
          {track && (
            <span className="gl-sofar">
              <i style={/** @type {any} */ ({ '--w': pct(track.total.done, track.total.target) })} />
              <em>{words(track.total.done)} so far</em>
            </span>
          )}
        </div>
        <div className="gl-goal">
          <small>By {PLAN.dueWords}</small>
          <Climb to={PLAN.clients} />
          <span>new flyer clients</span>
          {track && (
            <span className="gl-sofar">
              <i style={/** @type {any} */ ({ '--w': pct(track.clients.done, track.clients.target) })} />
              <em>{words(track.clients.done)} so far</em>
            </span>
          )}
        </div>
        <p className="gl-ratio">
          <span className="gl-dots" aria-hidden="true">
            {Array.from({ length: per }, (_, i) => (
              <i key={i} className={i === per - 1 ? 'hit' : ''} style={/** @type {any} */ ({ '--n': i })} />
            ))}
          </span>
          <span>
            <b>1 new client for every {per} leads texted.</b> That is {Math.round(100 / per)} in every 100.
          </span>
        </p>
      </section>

      {track ? (
        <section className={`gl-track ${track.head.tone}`} aria-live="polite">
          <span className="gl-light" aria-hidden="true" />
          <div>
            <h2>{track.head.title}</h2>
            <p>{track.head.line}</p>
            {track.capNote && <p className="gl-cap">{track.capNote}</p>}
          </div>
        </section>
      ) : (
        <section className="gl-track wait">
          <span className="gl-light" aria-hidden="true" />
          <div>
            <h2>The real numbers could not be read</h2>
            <p>The targets below are still right. Open the page again in a minute to see where you stand.</p>
          </div>
        </section>
      )}

      <section className="gl-count" aria-label={`Time left until ${PLAN.dueWords}`}>
        <h2>{over ? `${PLAN.dueWords} is here` : `Time left until ${PLAN.dueWords}`}</h2>
        <div className="gl-clock">
          {[
            ['days', left ? String(left.days) : '--'],
            ['hours', left ? two(left.hours) : '--'],
            ['min', left ? two(left.min) : '--'],
            ['sec', left ? two(left.sec) : '--'],
          ].map(([name, value]) => (
            <div key={name}>
              {/* A new key each change, so the number drops in again. */}
              <b key={value}>{value}</b>
              <span>{name}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="gl-climb">
        <div className="gl-sec">
          <h2>The climb</h2>
          <p className="muted">Leads texted a week. Tap a week to bring it forward.</p>
        </div>
        <div className="gl-chart" data-pick={show >= 0 ? show : undefined}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Leads texted a week: ${PLAN.weeks.map((w) => `${w.when}, ${words(w.leads)}`).join('; ')}`}>
            <defs>
              <linearGradient id="gl-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="gl-stop-a" />
                <stop offset="1" className="gl-stop-b" />
              </linearGradient>
            </defs>
            <line className="gl-base" x1="10" x2={W - 10} y1={FLOOR} y2={FLOOR} />
            {COLS.map((c, i) => (
              <rect
                key={i}
                className="gl-col"
                data-w={i}
                style={/** @type {any} */ ({ '--n': i })}
                x={c.x}
                y={c.y}
                width="160"
                height={c.h}
                rx="10"
                fill="url(#gl-fill)"
                onClick={() => setPicked(i)}
              />
            ))}
            <path ref={line} className="gl-line" pathLength="1" d={LINE} />
            <circle ref={lamp} className="gl-lamp" r="7" cx={COLS[0].mid} cy={COLS[0].y} />
            {COLS.map((c, i) => (
              <text key={i} className="gl-val" style={/** @type {any} */ ({ '--n': i })} x={c.mid} y={c.y - 14}>
                {words(PLAN.weeks[i].leads)}
              </text>
            ))}
            {COLS.map((c, i) => (
              <text key={i} className="gl-lab" x={c.mid} y={FLOOR + 26}>
                {PLAN.weeks[i].when}
              </text>
            ))}
          </svg>
        </div>
        <div className="gl-weeks">
          {PLAN.weeks.map((w, i) => (
            <button
              key={w.from}
              type="button"
              className="gl-week"
              aria-pressed={show === i}
              onClick={() => setPicked(i)}
              style={/** @type {any} */ ({ '--n': i, '--w': track ? pct(track.weeks[i].done, w.leads) : `${Math.round((100 * w.leads) / MOST)}%` })}
            >
              <span className="gl-when">
                {w.when}
                {at.now === i && <em>This week</em>}
                {track && <em className={`gl-state ${track.weeks[i].state}`}>{/** @type {Record<string, string>} */ (STATE)[track.weeks[i].state]}</em>}
              </span>
              <b>{words(w.leads)}</b>
              <strong>leads texted a week</strong>
              {track ? (
                <span className="gl-note">
                  <b>{words(track.weeks[i].done)}</b> texted so far.
                  {['on', 'behind'].includes(track.weeks[i].state) &&
                    ` Needs ${words(track.weeks[i].perDay)} a day for the ${track.weeks[i].daysLeft} ${track.weeks[i].daysLeft === 1 ? 'day' : 'days'} left.`}
                  {track.weeks[i].state === 'next' && ` ${w.note}`}
                </span>
              ) : (
                <span className="gl-note">{w.note}</span>
              )}
              <span className="gl-meter">
                <i />
              </span>
            </button>
          ))}
        </div>
        <p className="gl-xmas muted">December 25 is Christmas. No target that day.</p>
      </section>

      <section className="gl-finish">
        <div className="gl-end">
          <small>The finish line</small>
          <b>{PLAN.dueWords}</b>
          <p>
            {words(PLAN.leads)} leads texted in total and {words(PLAN.clients)} new flyer clients.
          </p>
        </div>
        <div className="gl-start">
          <small>Start date</small>
          <b>{PLAN.startWords}</b>
        </div>
      </section>
    </div>
  );
}
