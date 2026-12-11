'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { changeOf, niceMax, pointsFor, smoothPath, VIEWS } from '@/lib/graphRules';
import CountUp from './CountUp';

const PAD = { top: 30, right: 40, bottom: 34, left: 40 };
const SERIES = /** @type {const} */ ([
  { key: 'calls', name: 'Calls made', avg: 'avgCalls' },
  { key: 'sales', name: 'Sales made', avg: 'avgSales' },
]);
const SPAN_WORDS = { day: 'last 30 days', week: 'last 12 weeks', month: 'last 12 months', year: 'by year' };
const STORE = 'profile-graph-view';
const still = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Calls made and sales made over time, on My profile. Day / Week / Month / Year switch views in
 * the browser from the days the page read once (lib/graph.js), so switching costs no database read.
 * Each switch slides the pill, lets the old lines sink away and draws the new ones in; hover, touch
 * or the arrow keys walk a crosshair along the points. Reduced motion turns every movement off.
 * The dashed lines are the company average per person (lib/graphRules.js pointsFor), on the same scales.
 * @param {{ days: { d: string, calls: number, sales: number }[], team?: { d: string, who: string | null, calls?: number, sales?: number }[], today: string, who?: string }} props
 */
export default function ProfileGraph({ days, team = [], today, who = 'you' }) {
  const [view, setView] = useState('day');
  const [hidden, setHidden] = useState(/** @type {Record<string, boolean>} */ ({}));
  const [hover, setHover] = useState(/** @type {number | null} */ (null));
  const [width, setWidth] = useState(720);
  const [ghost, setGhost] = useState(/** @type {{ id: number, view: string } | null} */ (null));
  const [run, setRun] = useState(0);
  const wrap = useRef(/** @type {HTMLDivElement | null} */ (null));
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  // The view picked last time on this browser.
  useEffect(() => {
    const saved = window.localStorage.getItem(STORE);
    if (saved && saved !== 'day' && VIEWS.some((v) => v.key === saved)) setView(saved);
  }, []);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => pointsFor(days, view, today, team), [days, view, today, team]);
  const ghostData = useMemo(() => (ghost ? pointsFor(days, ghost.view, today, team) : null), [days, ghost, today, team]);

  const pick = (/** @type {string} */ key) => {
    if (key === view) return;
    if (!still()) setGhost({ id: Date.now(), view });
    setView(key);
    setHover(null);
    setRun((n) => n + 1);
    try {
      window.localStorage.setItem(STORE, key);
    } catch {
      /* private browsing: the pick is just not remembered */
    }
  };
  useEffect(() => {
    if (!ghost) return undefined;
    const t = setTimeout(() => setGhost(null), 520);
    return () => clearTimeout(t);
  }, [ghost]);

  const H = width < 520 ? 260 : 320;
  const shown = SERIES.filter((s) => !hidden[s.key]);
  const showAvg = team.length > 0 && !hidden.avg;
  // One graph, both lines. Calls run in the tens a day and sales in ones, so each line has its own
  // count: calls on the left edge, sales on the right (Thomas, 2026-12-10: "one graph with both
  // lines"). Both scales share the same five gridlines, and each edge's numbers wear its line's key.
  const geo = (/** @type {typeof data} */ d) => {
    const iw = width - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const n = d.points.length;
    const x = (/** @type {number} */ i) => PAD.left + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
    /** @type {Record<string, { top: number, step: number, y: (v: number) => number }>} */
    const lanes = {};
    for (const s of shown) {
      const { top, step } = niceMax(Math.max(0, ...d.points.map((p) => Math.max(p[s.key], showAvg ? p[s.avg] : 0))));
      lanes[s.key] = { top, step, y: (v) => PAD.top + ih - (v / top) * ih };
    }
    return { x, iw, ih, n, lanes };
  };
  const g = geo(data);
  const lines = (/** @type {typeof data} */ d, /** @type {ReturnType<typeof geo>} */ gg) =>
    shown.map((s) => {
      const lane = gg.lanes[s.key];
      const pts = /** @type {[number, number][]} */ (d.points.map((p, i) => [gg.x(i), lane.y(p[s.key])]));
      const line = smoothPath(pts);
      const area = pts.length ? `${line}L${pts.at(-1)?.[0]},${lane.y(0)}L${pts[0][0]},${lane.y(0)}Z` : '';
      const avgPts = /** @type {[number, number][]} */ (d.points.map((p, i) => [gg.x(i), lane.y(p[s.avg])]));
      return { ...s, pts, line, area, avgLine: showAvg ? smoothPath(avgPts) : '' };
    });
  const now = lines(data, g);
  const old = ghostData ? lines(ghostData, geo(ghostData)) : null;

  // Thin the axis words so they never touch: about one per 70 px, always the last one.
  const every = Math.max(1, Math.ceil(data.points.length / Math.max(2, Math.floor(g.iw / 70))));
  const ticks = data.points.map((p, i) => ({ ...p, i })).filter((p) => (data.points.length - 1 - p.i) % every === 0);

  const at = (/** @type {number} */ clientX) => {
    const box = wrap.current?.getBoundingClientRect();
    if (!box) return null;
    const px = ((clientX - box.left) / box.width) * width;
    const i = Math.round(((px - PAD.left) / g.iw) * (g.n - 1));
    return Math.max(0, Math.min(g.n - 1, i));
  };
  const onKey = (/** @type {import('react').KeyboardEvent} */ e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const d = e.key === 'ArrowRight' ? 1 : -1;
      setHover((h) => Math.max(0, Math.min(g.n - 1, h == null ? g.n - 1 : h + d)));
    } else if (e.key === 'Home') setHover(0);
    else if (e.key === 'End') setHover(g.n - 1);
    else if (e.key === 'Escape') setHover(null);
  };

  const hp = hover == null ? null : data.points[hover];
  const hx = hover == null ? 0 : g.x(hover);
  const tipLeft = hover == null ? 0 : hx + 226 > width ? Math.max(0, hx - 224) : hx + 14;
  const callsChange = changeOf(data.calls, data.before.calls);
  const salesChange = changeOf(data.sales, data.before.sales);
  const per100 = data.calls ? Math.round((data.sales / data.calls) * 1000) / 10 : 0;
  const empty = data.calls === 0 && data.sales === 0;
  const viewIndex = VIEWS.findIndex((v) => v.key === view);
  const ago = VIEWS[viewIndex].ago;
  const mine = who === 'you';

  return (
    <section className="card pg" aria-label="Calls and sales over time">
      <div className="pg-head">
        <div>
          <p className="goal-kicker">{mine ? 'Your numbers' : who === 'everyone' ? 'Everyone' : `${who}'s numbers`}</p>
          <h2>
            Calls and sales{' '}
            <span key={view} className="pg-span">
              {SPAN_WORDS[/** @type {keyof typeof SPAN_WORDS} */ (view)]}
            </span>
          </h2>
        </div>
        <div className="pg-switch" role="tablist" aria-label="Show the graph by" style={/** @type {any} */ ({ '--i': viewIndex, '--n': VIEWS.length })}>
          <i className="pg-pill" aria-hidden="true" />
          {VIEWS.map((v) => (
            <button key={v.key} type="button" role="tab" aria-selected={v.key === view} className={v.key === view ? 'on' : ''} onClick={() => pick(v.key)}>
              {v.name}
            </button>
          ))}
        </div>
      </div>

      <div className="pg-stats">
        <div className="pg-stat calls">
          <span className="pg-key" aria-hidden="true" />
          <div>
            <CountUp value={data.calls} />
            <span>calls made</span>
            {team.length > 0 && <small className="pg-avg">company avg {data.avgCalls}</small>}
          </div>
          {callsChange && (
            <em key={`c${run}`} className={`pg-chg ${callsChange.dir}`} title={`Against ${ago}: ${data.before.calls}`}>
              {callsChange.dir === 'up' ? '▲' : callsChange.dir === 'down' ? '▼' : '='} {callsChange.words}
            </em>
          )}
        </div>
        <div className="pg-stat sales">
          <span className="pg-key" aria-hidden="true" />
          <div>
            <CountUp value={data.sales} />
            <span>sales made</span>
            {team.length > 0 && <small className="pg-avg">company avg {data.avgSales}</small>}
          </div>
          {salesChange && (
            <em key={`s${run}`} className={`pg-chg ${salesChange.dir}`} title={`Against ${ago}: ${data.before.sales}`}>
              {salesChange.dir === 'up' ? '▲' : salesChange.dir === 'down' ? '▼' : '='} {salesChange.words}
            </em>
          )}
        </div>
        <div className="pg-stat rate">
          <div>
            <b>{per100}</b>
            <span>sales per 100 calls</span>
          </div>
        </div>
      </div>

      <div className="pg-legend">
        {SERIES.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`pg-leg ${s.key}${hidden[s.key] ? ' off' : ''}`}
            aria-pressed={!hidden[s.key]}
            onClick={() => setHidden((h) => ({ ...h, [s.key]: !h[s.key] && shown.length > 1 }))}
            title={hidden[s.key] ? `Show ${s.name.toLowerCase()}` : `Hide ${s.name.toLowerCase()}`}
          >
            <i aria-hidden="true" />
            {s.name}
          </button>
        ))}
        {team.length > 0 && (
          <button
            type="button"
            className={`pg-leg avg${hidden.avg ? ' off' : ''}`}
            aria-pressed={!hidden.avg}
            onClick={() => setHidden((h) => ({ ...h, avg: !h.avg }))}
            title="The company's calls and sales divided by the people who made calls in each point"
          >
            <i aria-hidden="true" />
            Company average
          </button>
        )}
      </div>

      <div
        ref={wrap}
        className={`pg-plot${hover != null ? ' hovering' : ''}`}
        tabIndex={0}
        role="img"
        aria-label={`${data.calls} calls and ${data.sales} sales, ${SPAN_WORDS[/** @type {keyof typeof SPAN_WORDS} */ (view)]}. Use the arrow keys to read each ${view}.`}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
        onPointerMove={(e) => setHover(at(e.clientX))}
        onPointerDown={(e) => setHover(at(e.clientX))}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(null)}
      >
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} aria-hidden="true">
          <defs>
            {SERIES.map((s) => (
              <linearGradient key={s.key} id={`${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className={`pg-stop ${s.key}`} stopOpacity=".32" />
                <stop offset="1" className={`pg-stop ${s.key}`} stopOpacity="0" />
              </linearGradient>
            ))}
            <clipPath id={`${uid}-reveal`}>
              <rect key={run} className="pg-reveal" x="0" y="0" width={width} height={H} />
            </clipPath>
          </defs>

          <g key={`grid${shown.map((s) => `${s.key}${g.lanes[s.key].top}`).join('')}`} className="pg-grid">
            {[0, 1, 2, 3, 4].map((k) => {
              const yy = PAD.top + g.ih - (k / 4) * g.ih;
              return (
                <g key={k}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={yy} y2={yy} className={k === 0 ? 'base' : ''} />
                  {shown.map((s) => (
                    <text
                      key={s.key}
                      x={s.key === 'calls' ? PAD.left - 10 : width - PAD.right + 10}
                      y={yy}
                      dy="0.32em"
                      textAnchor={s.key === 'calls' ? 'end' : 'start'}
                      className={`pg-num ${s.key}`}
                    >
                      {k * g.lanes[s.key].step}
                    </text>
                  ))}
                </g>
              );
            })}
            {shown.map((s) =>
              s.key === 'calls' ? (
                <g key={s.key}>
                  <line x1={0} x2={14} y1={PAD.top - 18} y2={PAD.top - 18} className="pg-lane-key calls" />
                  <text x={20} y={PAD.top - 18} dy="0.32em" className="pg-lane">
                    {s.name}
                  </text>
                </g>
              ) : (
                <g key={s.key}>
                  <text x={width - 20} y={PAD.top - 18} dy="0.32em" textAnchor="end" className="pg-lane">
                    {s.name}
                  </text>
                  <line x1={width - 14} x2={width} y1={PAD.top - 18} y2={PAD.top - 18} className="pg-lane-key sales" />
                </g>
              ),
            )}
          </g>
          <g key={`x${view}`} className="pg-x">
            {ticks.map((t) => (
              <text key={t.key} x={g.x(t.i)} y={H - 10} textAnchor={t.i === g.n - 1 ? 'end' : t.i === 0 ? 'start' : 'middle'} className={hover === t.i ? 'on' : ''}>
                {t.tick}
              </text>
            ))}
          </g>

          {old && (
            <g key={ghost?.id} className="pg-ghost">
              {old.map((s) => (
                <path key={s.key} d={s.line} className={`pg-line ${s.key}`} />
              ))}
              {old.map((s) => s.avgLine && <path key={`a${s.key}`} d={s.avgLine} className={`pg-line avg ${s.key}`} />)}
            </g>
          )}

          <g key={`now${run}`} className="pg-now">
            <g clipPath={`url(#${uid}-reveal)`}>
              {now.map((s) => (
                <path key={s.key} d={s.area} fill={`url(#${uid}-${s.key})`} className={`pg-area ${s.key}`} />
              ))}
              {now.map((s) => s.avgLine && <path key={`a${s.key}`} d={s.avgLine} className={`pg-line avg ${s.key}`} />)}
            </g>
            {now.map((s) => (
              <g key={s.key}>
                <path d={s.line} pathLength={1} className={`pg-line ${s.key}`} />
                {s.key === 'sales' &&
                  data.points.map((p, i) =>
                    p.sales > 0 ? (
                      <circle
                        key={p.key}
                        cx={s.pts[i][0]}
                        cy={s.pts[i][1]}
                        r="4.5"
                        className="pg-sale"
                        style={/** @type {any} */ ({ '--d': `${0.25 + (i / Math.max(1, g.n - 1)) * 0.75}s` })}
                      />
                    ) : null,
                  )}
                <circle cx={s.pts.at(-1)?.[0]} cy={s.pts.at(-1)?.[1]} r="5" className={`pg-end ${s.key}`} />
              </g>
            ))}
          </g>

          {empty && (
            <text x={PAD.left + g.iw / 2} y={PAD.top + g.ih / 2 - 10} textAnchor="middle" className="pg-empty">
              Nothing yet in this span
            </text>
          )}

          <g className="pg-cross" style={{ transform: `translateX(${hx}px)`, opacity: hover == null ? 0 : 1 }}>
            <line x1="0" x2="0" y1={PAD.top} y2={H - PAD.bottom} />
          </g>
          {hp && showAvg && shown.map((s) => <circle key={`a${s.key}`} cx={hx} cy={g.lanes[s.key].y(hp[s.avg])} r="4" className={`pg-dot avg ${s.key}`} />)}
          {hp && shown.map((s) => <circle key={s.key} cx={hx} cy={g.lanes[s.key].y(hp[s.key])} r="6" className={`pg-dot ${s.key}`} />)}
        </svg>

        <div className={`pg-tip${hp ? ' show' : ''}`} style={{ transform: `translate(${tipLeft}px, ${PAD.top}px)` }} aria-hidden="true">
          {hp && (
            <>
              <p>{hp.long}</p>
              {shown.map((s) => (
                <div key={s.key} className={`pg-row ${s.key}`}>
                  <i />
                  <b>{hp[s.key]}</b>
                  <span>{s.key === 'calls' ? (hp.calls === 1 ? 'call' : 'calls') : hp.sales === 1 ? 'sale' : 'sales'}</span>
                  {showAvg && <small>avg {hp[s.avg]}</small>}
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      <details className="pg-table">
        <summary>See the numbers</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">{VIEWS[viewIndex].name}</th>
              <th scope="col">Calls</th>
              <th scope="col">Sales</th>
              {team.length > 0 && <th scope="col">Company avg calls</th>}
              {team.length > 0 && <th scope="col">Company avg sales</th>}
            </tr>
          </thead>
          <tbody>
            {[...data.points].reverse().map((p) => (
              <tr key={p.key}>
                <th scope="row">{p.long}</th>
                <td>{p.calls}</td>
                <td>{p.sales}</td>
                {team.length > 0 && <td>{p.avgCalls}</td>}
                {team.length > 0 && <td>{p.avgSales}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
