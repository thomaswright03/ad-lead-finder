// The Settings page's usage counters, as plain rules with no database (tested in test/usage.test.mjs):
// Claude tokens per period, GitHub Actions minutes this month, and the Meta request limit.

/** The periods the token count can show. The days are Phoenix days (APP_TIMEZONE); a week starts Monday. */
export const PERIODS = /** @type {const} */ ([
  ['day', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
  ['all', 'All time'],
]);

/** @param {unknown} p @returns {'day' | 'week' | 'month' | 'all'} */
export function period(p) {
  const s = String(p || '');
  return s === 'day' || s === 'week' || s === 'all' ? s : 'month';
}

// What each feature name (leadfinder/usage.py) is, in plain words.
/** @type {Record<string, string>} */
const FEATURES = {
  reply: 'Bot replies',
  nudge: 'Bot follow-ups',
  'handoff check': 'Bot hand-off checks',
  'daily review': "Bot's daily review",
  flyer: 'Making flyers',
  'flyer check': 'Flyer look-and-fix',
  'flyer photo': 'Flyer photo picking',
  screenshots: 'Reading ad screenshots',
  'ask ai': 'Ask AI (Results)',
};
/** @param {string} f */
export const featureName = (f) => FEATURES[f] || f.charAt(0).toUpperCase() + f.slice(1);

/** "1.2M", "45.3K", "812": short token counts. @param {number} n */
export function short(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(v));
}

/**
 * The minutes GitHub counts for one run: each job from its start to its end, rounded up to a whole
 * minute (a job that never started counts 0). GitHub's run "updated" time is not used, because it
 * moves when a run is touched later.
 * @param {{ started_at?: string | null, completed_at?: string | null }[]} jobs
 */
export function runMinutes(jobs) {
  let m = 0;
  for (const j of jobs) {
    const start = Date.parse(j.started_at || '');
    const end = Date.parse(j.completed_at || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    m += Math.ceil((end - start) / 60000);
  }
  return m;
}

/**
 * Minutes per workflow, biggest first.
 * @param {{ workflow: string, minutes: number }[]} rows  one per run
 */
export function byWorkflow(rows) {
  /** @type {Map<string, { name: string, minutes: number, runs: number }>} */
  const by = new Map();
  for (const r of rows) {
    const w = by.get(r.workflow) || { name: r.workflow, minutes: 0, runs: 0 };
    w.minutes += Number(r.minutes);
    w.runs += 1;
    by.set(r.workflow, w);
  }
  return [...by.values()].sort((a, b) => b.minutes - a.minutes || b.runs - a.runs);
}

/** The first moment of this month in UTC (GitHub counts Actions minutes per calendar month, UTC). */
export function monthStartUTC(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * The owner's maximum of requests to Meta per rolling 24 hours, from the Settings form.
 * Blank or 0 = no limit. Returns null for no limit, a whole number, or 'bad' for anything else.
 * @param {unknown} v
 */
export function parseMax(v) {
  const s = String(v ?? '')
    .replace(/[,\s]/g, '')
    .trim();
  if (!s || s === '0') return null;
  if (!/^\d{1,7}$/.test(s)) return 'bad';
  return Number(s);
}

/**
 * When the rolling 24 hours will have room again: the moment enough of the oldest requests pass
 * 24 hours old to bring the count under the maximum. Null when there is room now (or no maximum).
 * @param {{ at: Date | string, n: number }[]} rows  the last 24 hours, oldest first
 * @param {number | null} max
 */
export function roomAgainAt(rows, max) {
  if (!max) return null;
  let used = rows.reduce((s, r) => s + Number(r.n), 0);
  if (used < max) return null;
  for (const r of rows) {
    used -= Number(r.n);
    if (used < max) return new Date(new Date(r.at).getTime() + 24 * 3600 * 1000);
  }
  return null;
}
