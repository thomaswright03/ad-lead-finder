'use client';
import { useState, useSyncExternalStore, useTransition } from 'react';
import CountUp from './CountUp';
import { realNumbersAction } from '@/lib/bottleneckActions';
import { clean, count, dollars, flow, LIMITS, PRICES, SPANS, START, verdict } from '@/lib/bottleneckRules';

// The Bottleneck page (Thomas, 2026-12-11): five numbers stacked on the left, one hose on the right
// that carries leads down to dollars. The hose is as wide as each number, so the tight spot shows,
// and it is clamped in red where the money is held back. The numbers are kept in this browser only
// (localStorage): nothing is read from or saved to the database.

const KEY = 'bottleneck-v1';
const CHANGED = 'bottleneck:changed';
const listen = (/** @type {() => void} */ fn) => {
  window.addEventListener('storage', fn);
  window.addEventListener(CHANGED, fn);
  return () => {
    window.removeEventListener('storage', fn);
    window.removeEventListener(CHANGED, fn);
  };
};
const read = () => {
  try {
    return localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
};
/** What is typed in each box, as typed (so "19." can be on its way to "19.5"). @param {string} raw @returns {Record<string, string>} */
const typed = (raw) => {
  try {
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object')
      return Object.fromEntries(Object.keys(START).map((k) => [k, typeof saved[k] === 'string' ? saved[k] : String(/** @type {Record<string, number>} */ (START)[k])]));
  } catch {
    // nothing saved yet, or not ours
  }
  return Object.fromEntries(Object.entries(START).map(([k, v]) => [k, String(v)]));
};
const save = (/** @type {Record<string, string>} */ next) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // private windows may refuse: the page still works until it is closed
  }
  window.dispatchEvent(new Event(CHANGED));
};

const ROW = 160; // one number's stretch of hose, in drawing units
const MID = 50;
/** A smooth outline through [y, half-width] points, mirrored around the middle. @param {number[][]} pts */
const outline = (pts) => {
  const side = (/** @type {number[][]} */ p, /** @type {number} */ sign) =>
    p
      .map(([y, w], i) => {
        const x = MID + sign * w;
        if (i === 0) return `${x.toFixed(2)},${y}`;
        const [py, pw] = p[i - 1];
        const half = (py + y) / 2;
        return `C${(MID + sign * pw).toFixed(2)},${half} ${x.toFixed(2)},${half} ${x.toFixed(2)},${y}`;
      })
      .join(' ');
  const back = [...pts].reverse();
  return `M${side(pts, -1)} L${side(back, 1).replace(/^([\d.]+),([\d.]+)/, '$1,$2')} Z`;
};

/** @param {{ n: ReturnType<typeof clean>, f: ReturnType<typeof flow> }} props */
function Hose({ n, f }) {
  const scale = 38 / Math.max(n.leads, n.texts);
  const wL = Math.max(n.leads * scale, 3);
  const wT = Math.max(n.texts * scale, 3);
  const wF = Math.max(f.out * scale, 3);
  const wS = Math.max(wF * Math.sqrt(1 / n.perSale), 1.8);
  const H = ROW;
  const wall = outline([
    [0, wL + 3],
    [H * 0.7, wL + 3],
    [H * 1.3, wT + 3],
    [H * 2.05, wT + 3],
    [H * 2.85, wS + 2.2],
    [H * 3, wS + 2.2],
  ]);
  const inside = outline([
    [0, wL],
    [H * 0.7, wL],
    [H * 1.3, wT],
    [H * 2.05, wT],
    [H * 2.85, wS],
    [H * 3, wS],
  ]);
  const water = outline([
    [0, wL],
    [H * 0.7, wL],
    [H * 1.3, wF],
    [H * 2.05, wF],
    [H * 2.85, wS],
    [H * 3, wS],
  ]);
  const clampAt = f.pinch === 'leads' ? H * 0.5 : H * 1.6;
  const clampW = (f.pinch === 'leads' ? wL : wT) + 6;
  const top = H * 4 + 64;
  const bottom = H * 5 - 16;
  const level = Math.min(f.share, 1) * (bottom - top);
  return (
    <svg className="bn-svg" viewBox={`0 0 100 ${H * 5}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="bn-wall" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#065f46" />
          <stop offset="0.35" stopColor="#34d399" />
          <stop offset="1" stopColor="#064e3b" />
        </linearGradient>
        <linearGradient id="bn-water" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.7" stopColor="#6366f1" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
        <linearGradient id="bn-shine" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0.15" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.32" stopColor="#fff" stopOpacity="0.38" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="bn-gold" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.22" stopColor="#fbbf24" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
        <linearGradient id="bn-coin" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <path d={wall} fill="url(#bn-wall)" />
      <path d={inside} className="bn-empty" />
      <path d={water} fill="url(#bn-water)" />
      <path d={water} fill="url(#bn-shine)" />
      <line className="bn-run" x1={MID} x2={MID} y1="6" y2={H * 2.8} vectorEffect="non-scaling-stroke" />
      {/* The dollars: what comes out of the nozzle, down into the goal. */}
      <rect x={MID - wS} y={H * 3} width={wS * 2} height={top - H * 3 + (bottom - top - level)} fill="url(#bn-gold)" />
      {/* Leads that never get a text spill where the hose narrows. */}
      {f.pinch === 'texts' &&
        [0, 1, 2, 3].map((i) => (
          <ellipse
            key={`s${i}`}
            className="bn-drop spill"
            style={{ animationDelay: `${i * 0.35}s` }}
            cx={MID + (i % 2 ? 1 : -1) * (wL + 4 + i)}
            cy={H * 0.86 + i * 6}
            rx="1.6"
            ry="5"
          />
        ))}
      {/* The businesses that do not buy leave at the nozzle. */}
      {n.perSale > 1 &&
        [0, 1, 2, 3, 4, 5].map((i) => (
          <ellipse
            key={`d${i}`}
            className="bn-drop"
            style={{ animationDelay: `${i * 0.27}s` }}
            cx={MID + (i % 2 ? 1 : -1) * (wF * 0.5 + 7 + i * 2)}
            cy={H * 2.2 + i * 13}
            rx="1.7"
            ry="5.5"
          />
        ))}
      {f.pinch && !f.reached && (
        <g className="bn-clamp">
          <rect className="bn-clamp-glow" x={MID - clampW - 3} y={clampAt - 16} width={clampW * 2 + 6} height="32" rx="6" />
          <rect x={MID - clampW} y={clampAt - 9} width={clampW * 2} height="18" rx="4" vectorEffect="non-scaling-stroke" />
          <rect className="jaw" x={MID - clampW - 5} y={clampAt - 5} width="5" height="10" rx="1" />
          <rect className="jaw" x={MID + clampW} y={clampAt - 5} width="5" height="10" rx="1" />
        </g>
      )}
      {/* The goal: a tank that fills as the month's money nears it. */}
      <rect className="bn-tank-back" x="14" y={top} width="72" height={bottom - top} rx="5" />
      <rect x="14" y={bottom - level} width="72" height={level} rx="3" fill="url(#bn-coin)" />
      {[0.25, 0.5, 0.75].map((t) => (
        <line key={t} className="bn-tick" x1="14" x2="24" y1={bottom - t * (bottom - top)} y2={bottom - t * (bottom - top)} vectorEffect="non-scaling-stroke" />
      ))}
      <rect className="bn-tank" x="14" y={top} width="72" height={bottom - top} rx="5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/**
 * One number: its name, the box, the slider, and what one more is worth.
 * @param {{ id: string, step: number, name: string, value: string, onChange: (v: string) => void, worth: import('react').ReactNode, pinch?: boolean, big: string, small: string, children?: import('react').ReactNode }} props
 */
function Stat({ id, step, name, value, onChange, worth, pinch, big, small, children }) {
  const [min, max, by] = /** @type {Record<string, number[]>} */ (LIMITS)[id];
  const shown = Math.min(Math.max(parseFloat(value) || min, min), max);
  return (
    <div className={`bn-row${pinch ? ' pinch' : ''}`}>
      <div className="bn-card">
        <div className="bn-card-top">
          <i>{step}</i>
          <label htmlFor={`bn-${id}`}>{name}</label>
          {pinch && <span className="bn-flag">Bottleneck</span>}
        </div>
        <div className="bn-ctl">
          <input id={`bn-${id}`} type="number" inputMode="decimal" min={min} step={id === 'price' ? 0.01 : by} value={value} onChange={(e) => onChange(e.target.value)} />
          <input
            type="range"
            aria-label={`${name}, slider`}
            min={min}
            max={max}
            step={by}
            value={shown}
            style={/** @type {any} */ ({ '--fill': `${((shown - min) / (max - min)) * 100}%` })}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
        {children}
        <p className="bn-worth">{worth}</p>
      </div>
      <div className="bn-out">
        <b>{big}</b>
        {small && <span>{small}</span>}
      </div>
    </div>
  );
}

/** @param {{ amount: number, zero: string, children: import('react').ReactNode }} props */
const Worth = ({ amount, zero, children }) =>
  amount > 0 ? (
    <>
      <b className="plus">+{dollars(amount)}</b> a month {children}
    </>
  ) : (
    <>
      <b className="none">+$0</b> {zero}
    </>
  );

export default function Bottleneck() {
  const raw = useSyncExternalStore(listen, read, () => '');
  const boxes = typed(raw);
  const n = clean(boxes);
  const f = flow(n);
  const v = verdict(n);
  const set = (/** @type {string} */ k) => (/** @type {string} */ value) => save({ ...boxes, [k]: value });
  const picked = PRICES.find(([, p]) => Math.abs(Number(p) - n.price) < 0.005);
  const guesses = !raw;
  // "Use your real numbers": one read of the database per tap, nothing on its own.
  const [real, setReal] = useState(/** @type {{ span?: number, note?: string, error?: string }} */ ({}));
  const [busy, start] = useTransition();
  const fillReal = (/** @type {number} */ span) =>
    start(async () => {
      /** @type {{ fill?: Record<string, string>, note?: string, error?: string }} */
      const res = await realNumbersAction(span).catch(() => ({ error: 'Your numbers could not be read right now. Nothing was changed. Try again in a minute.' }));
      if (res.fill && Object.keys(res.fill).length) save({ ...boxes, ...res.fill });
      setReal({ span, note: res.note, error: res.error });
    });
  return (
    <div className="bn">
      <section className={`bn-hero ${v.tone}`} role="status" aria-live="polite">
        <div className="bn-hero-words">
          <span className="bn-eyebrow">{v.label}</span>
          <h2>{v.title}</h2>
          <p>{v.text}</p>
        </div>
        <dl className="bn-kpis">
          <div>
            <dt>Now</dt>
            <dd>
              {dollars(Math.round(f.month)).replace(/\.00$/, '')}
              <small>a month</small>
            </dd>
          </div>
          <div>
            <dt>{f.pinch ? 'With the bottleneck fixed' : 'With leads and texts matched'}</dt>
            <dd>
              {dollars(Math.round(f.unlocked)).replace(/\.00$/, '')}
              <small>a month</small>
            </dd>
          </div>
          <div>
            <dt>Of your goal</dt>
            <dd>
              <CountUp value={Math.min(Math.round(f.share * 100), 999)} />%
              <span className="bn-meter">
                <i style={{ width: `${Math.min(f.share, 1) * 100}%` }} />
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="bn-real" aria-label="Use your real numbers">
        <div className="bn-real-row">
          <b>Use your real numbers</b>
          <div className="bn-real-btns">
            {SPANS.map(([days, label]) => (
              <button key={days} type="button" className={`btn small${real.span === days && !real.error ? ' on' : ''}`} disabled={busy} onClick={() => fillReal(days)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className={`bn-real-note${real.error ? ' bad' : ''}`} role="status">
          {busy
            ? 'Reading your numbers…'
            : real.error || real.note || 'One tap fills the boxes below from what really happened: leads found, "I know them" texts sent, and paid orders.'}
        </p>
      </section>

      <section className="bn-board" aria-label="Your numbers and the hose">
        <div className="bn-tube" aria-hidden="true" />
        <Hose n={n} f={f} />
        <Stat
          id="leads"
          step={1}
          name="New leads per day"
          value={boxes.leads}
          onChange={set('leads')}
          pinch={f.pinch === 'leads' && !f.reached}
          big={`${count(n.leads)} leads a day`}
          small={n.leads > n.texts ? `${count(f.idle)} a day never get a text` : n.leads < n.texts ? `${count(f.idle)} short of what you can text` : 'every one gets a text'}
          worth={
            <Worth amount={f.worth.leads} zero="right now. Texts per day is the limit.">
              for each extra lead a day
            </Worth>
          }
        />
        <Stat
          id="texts"
          step={2}
          name={'"I know them" texts sent per day'}
          value={boxes.texts}
          onChange={set('texts')}
          pinch={f.pinch === 'texts' && !f.reached}
          big={`${count(f.out)} texts go out`}
          small={n.texts > n.leads ? `room for ${count(f.idle)} more a day` : n.texts < n.leads ? 'sending at the limit' : 'matched with your leads'}
          worth={
            <Worth amount={f.worth.texts} zero="right now. Leads per day is the limit.">
              for each extra text a day
            </Worth>
          }
        />
        <Stat
          id="perSale"
          step={3}
          name={'"I know them" texts per sale'}
          value={boxes.perSale}
          onChange={set('perSale')}
          big={`${count(f.sales)} sales a day`}
          small={n.perSale > 1 ? `${count(n.perSale - 1)} of every ${count(n.perSale)} do not buy` : 'every text sells'}
          worth={
            <Worth amount={f.worth.perSale} zero="to gain: every text already sells.">
              for one fewer text per sale
            </Worth>
          }
        />
        <Stat
          id="price"
          step={4}
          name="Average price per sale"
          value={boxes.price}
          onChange={set('price')}
          big={`${dollars(f.day)} a day`}
          small={`${dollars(n.price)} a sale`}
          worth={
            <Worth amount={f.worth.price} zero="">
              for each extra $1 per sale
            </Worth>
          }
        >
          <label className="bn-pick">
            <span className="sr-only">Pick a price</span>
            <select value={picked ? String(picked[1]) : ''} onChange={(e) => e.target.value && set('price')(e.target.value)}>
              <option value="">Pick a price</option>
              {PRICES.map(([label, p]) => (
                <option key={label} value={String(p)}>
                  {label} ${p}
                </option>
              ))}
            </select>
          </label>
        </Stat>
        <Stat
          id="goal"
          step={5}
          name="Revenue goal per month"
          value={boxes.goal}
          onChange={set('goal')}
          big={`${dollars(f.month)} a month`}
          small={`${count(Math.min(f.share * 100, 999))}% of ${dollars(n.goal).replace(/\.00$/, '')}`}
          worth={
            f.reached ? (
              'You are past the goal.'
            ) : (
              <>
                The goal takes <b>{count(f.needed)}</b> leads and texts a day at these rates. You have {count(f.out)}.
              </>
            )
          }
        />
      </section>

      <p className="bn-foot">
        <span>
          {guesses ? 'These are starting guesses. Type in your real numbers.' : 'Your numbers are kept in this browser.'} A month is 30 days, and each lead gets one &quot;I know
          them&quot; text. Before tax and card fees.
        </span>
        <button
          type="button"
          className="btn small"
          onClick={() => {
            try {
              localStorage.removeItem(KEY);
            } catch {
              // nothing to remove
            }
            window.dispatchEvent(new Event(CHANGED));
          }}
        >
          Reset to starting guesses
        </button>
      </p>
    </div>
  );
}
