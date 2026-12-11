// The calls-and-sales graph on My profile (components/ProfileGraph.js). The page reads one row per
// day from the database (lib/graph.js, a single GROUP BY); everything here turns those days into the
// points of each view, in the browser, so changing Day / Week / Month / Year costs no database read.
// No database here, so it is tested on its own (test/graphRules.test.mjs).

/** The four views, in the order of the switch. `span` is how many points each one shows. */
export const VIEWS = [
  { key: 'day', name: 'Day', span: 30, ago: 'the 30 days before' },
  { key: 'week', name: 'Week', span: 12, ago: 'the 12 weeks before' },
  { key: 'month', name: 'Month', span: 12, ago: 'the 12 months before' },
  { key: 'year', name: 'Year', span: 3, ago: 'the year before' },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Dates are plain YYYY-MM-DD days (already in the app's time zone), handled as UTC midnights so
// adding days never crosses a clock change.
const ms = (/** @type {string} */ d) => Date.parse(`${d}T00:00:00Z`);
const iso = (/** @type {number} */ t) => new Date(t).toISOString().slice(0, 10);
const addDays = (/** @type {string} */ d, /** @type {number} */ n) => iso(ms(d) + n * 86400000);
/** The Monday of the week a day is in (weeks run Monday to Sunday). */
export const mondayOf = (/** @type {string} */ d) => addDays(d, -((new Date(ms(d)).getUTCDay() + 6) % 7));

const short = (/** @type {string} */ d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** Which point of a view a day falls in: the key that names that point. */
export function bucketOf(/** @type {string} */ day, /** @type {string} */ view) {
  if (view === 'week') return mondayOf(day);
  if (view === 'month') return day.slice(0, 7);
  if (view === 'year') return day.slice(0, 4);
  return day;
}

/** The keys of the points a view shows, oldest first, ending with the one `today` is in. `back`
 *  shifts the whole window that many spans into the past (1 = the window before). */
export function keysFor(/** @type {string} */ view, /** @type {string} */ today, span = 30, back = 0) {
  const out = [];
  for (let i = span * (back + 1) - 1; i >= span * back; i -= 1) {
    if (view === 'day') out.push(addDays(today, -i));
    else if (view === 'week') out.push(addDays(mondayOf(today), -7 * i));
    else if (view === 'month') {
      const y = Number(today.slice(0, 4));
      const m = Number(today.slice(5, 7)) - 1 - i;
      const yy = y + Math.floor(m / 12);
      out.push(`${yy}-${String((((m % 12) + 12) % 12) + 1).padStart(2, '0')}`);
    } else out.push(String(Number(today.slice(0, 4)) - i));
  }
  return out;
}

/** The axis word under a point, and the longer words in its tooltip. */
export function labelOf(/** @type {string} */ key, /** @type {string} */ view) {
  if (view === 'week') {
    const end = addDays(key, 6);
    return { tick: short(key), long: `Week of ${short(key)} to ${short(end)}${key.slice(0, 4) === end.slice(0, 4) ? '' : `, ${end.slice(0, 4)}`}` };
  }
  if (view === 'month') {
    const name = MONTHS[Number(key.slice(5, 7)) - 1];
    return { tick: name, long: `${name} ${key.slice(0, 4)}` };
  }
  if (view === 'year') return { tick: key, long: key };
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms(key)).getUTCDay()];
  return { tick: short(key), long: `${wd}, ${short(key)}, ${key.slice(0, 4)}` };
}

/**
 * The points of one view.
 *  days:  [{ d: 'YYYY-MM-DD', calls, sales }] in any order (days with nothing may be left out)
 *  today: 'YYYY-MM-DD' in the app's time zone
 *  team:  the whole company, for the company average: [{ d, who, calls }] for each person's calls
 *         on a day, and [{ d, who: null, sales }] for the company's sales on a day
 * The year view reaches back to the first year with anything in it (at least 3 years shown).
 * The company average of a point is the company's calls (and sales) in it divided by the number of
 * people who logged a call in it, so a day off for half the team does not halve the average.
 * Returns { points: [{ key, tick, long, calls, sales, avgCalls, avgSales }], calls, sales,
 * avgCalls, avgSales, before: { calls, sales } } where calls and sales are the window's totals,
 * avgCalls and avgSales the window's company average per person, and `before` the window just before.
 */
export function pointsFor(
  /** @type {{ d: string, calls: number, sales: number }[]} */ days,
  /** @type {string} */ view,
  /** @type {string} */ today,
  /** @type {{ d: string, who: string | null, calls?: number, sales?: number }[]} */ team = [],
) {
  const v = VIEWS.find((x) => x.key === view) || VIEWS[0];
  let span = v.span;
  if (v.key === 'year') {
    const first = days.reduce((y, r) => Math.min(y, Number(String(r.d).slice(0, 4)) || y), Number(today.slice(0, 4)));
    span = Math.max(v.span, Number(today.slice(0, 4)) - first + 1);
  }
  /** @type {Map<string, { calls: number, sales: number }>} */
  const sums = new Map();
  for (const r of days || []) {
    const k = bucketOf(String(r.d).slice(0, 10), v.key);
    const s = sums.get(k) || { calls: 0, sales: 0 };
    s.calls += Number(r.calls) || 0;
    s.sales += Number(r.sales) || 0;
    sums.set(k, s);
  }
  /** @type {Map<string, { calls: number, sales: number, people: Set<string> }>} */
  const co = new Map();
  const coOf = (/** @type {string} */ k) => {
    if (!co.has(k)) co.set(k, { calls: 0, sales: 0, people: new Set() });
    return /** @type {{ calls: number, sales: number, people: Set<string> }} */ (co.get(k));
  };
  for (const r of team || []) {
    const c = coOf(bucketOf(String(r.d).slice(0, 10), v.key));
    c.sales += Number(r.sales) || 0;
    if (r.who && Number(r.calls) > 0) {
      c.calls += Number(r.calls);
      c.people.add(r.who);
    }
  }
  const avg = (/** @type {number} */ n, /** @type {number} */ people) => (people ? Math.round((n / people) * 10) / 10 : 0);
  const keys = keysFor(v.key, today, span);
  const points = keys.map((key) => {
    const c = co.get(key);
    return {
      key,
      ...labelOf(key, v.key),
      ...(sums.get(key) || { calls: 0, sales: 0 }),
      avgCalls: avg(c?.calls || 0, c?.people.size || 0),
      avgSales: avg(c?.sales || 0, c?.people.size || 0),
    };
  });
  const total = (/** @type {{ calls: number, sales: number }[]} */ list) => list.reduce((a, p) => ({ calls: a.calls + p.calls, sales: a.sales + p.sales }), { calls: 0, sales: 0 });
  const before = total(keysFor(v.key, today, span, 1).map((k) => sums.get(k) || { calls: 0, sales: 0 }));
  const people = new Set();
  let coCalls = 0;
  let coSales = 0;
  for (const k of keys) {
    const c = co.get(k);
    if (!c) continue;
    coCalls += c.calls;
    coSales += c.sales;
    for (const p of c.people) people.add(p);
  }
  return { points, ...total(points), avgCalls: avg(coCalls, people.size), avgSales: avg(coSales, people.size), before };
}

/** A round top for the axis and its gridlines: `steps` even steps of 1, 2, 2.5 or 5 times a power of ten. */
export function niceMax(/** @type {number} */ max, steps = 4) {
  const need = Math.max(1, Math.ceil((Number(max) || 0) / steps));
  for (let pow = 1; ; pow *= 10) {
    const step = [1, 2, 2.5, 5].map((x) => x * pow).find((x) => Number.isInteger(x) && x >= need);
    if (step) return { top: step * steps, step };
  }
}

/** "▲ 20%" style change against the window before, or null when there is nothing to compare. */
export function changeOf(/** @type {number} */ now, /** @type {number} */ was) {
  if (!was) return now ? { dir: 'up', words: 'new' } : null;
  const pct = Math.round(((now - was) / was) * 100);
  if (pct === 0) return { dir: 'flat', words: 'same' };
  return { dir: pct > 0 ? 'up' : 'down', words: `${Math.abs(pct)}%` };
}

/** A smooth line through the points (monotone cubic, so it never swings above a peak or below 0). */
export function smoothPath(/** @type {[number, number][]} */ pts) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / (dx[i] || 1));
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i += 1) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  // Fritsch-Carlson: shorten the tangents where they would overshoot.
  for (let i = 0; i < n - 1; i += 1) {
    if (m[i] === 0) {
      t[i] = 0;
      t[i + 1] = 0;
      continue;
    }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      t[i] = k * a * m[i];
      t[i + 1] = k * b * m[i];
    }
  }
  const f = (/** @type {number} */ v) => Math.round(v * 100) / 100;
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    d += `C${f(pts[i][0] + h)},${f(pts[i][1] + h * t[i])} ${f(pts[i + 1][0] - h)},${f(pts[i + 1][1] - h * t[i + 1])} ${f(pts[i + 1][0])},${f(pts[i + 1][1])}`;
  }
  return d;
}
