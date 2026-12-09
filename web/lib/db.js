import postgres from 'postgres';

// One small pool, reused across requests. prepare:false works with Neon's pooled address.
// When the database is down a page must fail fast with its friendly error, not hang: a connection
// gives up after 5 s (default 30), and a retry waits a quarter second (the default back-off grows
// to 20 s per try, so queued queries waited minutes).
export const FAIL_FAST = { connect_timeout: 5, backoff: () => 0.25 };
const g = globalThis;
export const sql =
  g.__sql ??
  (g.__sql = postgres(process.env.DATABASE_URL || 'postgresql://localhost/missing', {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    onnotice: () => {},
    ...FAIL_FAST,
  }));

export const TZ = process.env.APP_TIMEZONE || 'America/Phoenix';

/** Today's date (YYYY-MM-DD) in the caller's time zone, plus an offset in days. */
export function today(plusDays = 0) {
  const now = new Date(Date.now() + plusDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
}

/** A day as people say it: "Tue, Dec 8" (with the year when it is not this year). A plain date
 *  (a follow-up day) is shown as that day; a moment in time as its day in Phoenix. */
export function fmtDate(d) {
  if (!d) return '';
  const plain = typeof d === 'string' ? /^\d{4}-\d{2}-\d{2}$/.test(d) : d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  const when = typeof d === 'string' ? new Date(plain ? `${d}T00:00:00Z` : d) : d;
  if (Number.isNaN(when.getTime())) return String(d);
  const zone = plain ? 'UTC' : TZ;
  const year = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric' }).format(when);
  const thisYear = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric' }).format(new Date());
  return when.toLocaleDateString('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', ...(year !== thisYear && { year: 'numeric' }) });
}

export function fmtTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleString('en-US', {
    timeZone: TZ,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Runs a query; if the tables don't exist yet (lead finder never ran), returns the fallback. */
export async function safe(query, fallback) {
  try {
    return await query;
  } catch (e) {
    if (e.code === '42P01') return fallback;
    throw e;
  }
}
