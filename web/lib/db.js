import postgres from 'postgres';
import { CONNECT_SECONDS, retryConnecting } from './dbRetry.js';

// One small pool, reused across requests. prepare:false works with Neon's pooled address.
// When the database is down a page must fail fast with its friendly error, not hang: a connection
// gives up after 4 s (default 30) and is tried 3 times (dbRetry.js), and a retry waits a quarter second (the default back-off grows
// to 20 s per try, so queued queries waited minutes).
const FAIL_FAST = { connect_timeout: CONNECT_SECONDS, backoff: () => 0.25 };
// The free Aiven database (2026-12-19) takes only 20 connections at a time, for every server copy
// of this app, the order site and the GitHub jobs together. When they ran out, every save and page
// failed with "remaining connection slots are reserved" (Thomas, 2026-12-19: "almost every button
// doesn't work"). So each server copy keeps at most 2, lets an unused one go after 5 s, and the
// database itself closes any connection left unused for a minute: a server copy that Vercel froze
// cannot close its own, and those used to hold the slots until it was thrown away.
// statement_timeout: a query still running after 30 s is stopped by the database. When Vercel ends a
// request at 60 s its query used to run on with nobody waiting for it, and a few of those kept the
// small server so busy that nobody could sign in (2026-12-25). jit off: compiling a query took half a
// second, longer than running it.
export const FEW_CONNECTIONS = { max: 2, idle_timeout: 5, max_lifetime: 5 * 60, connection: { idle_session_timeout: 60_000, statement_timeout: 30_000, jit: 'off' } };
const g = globalThis;
export const sql =
  g.__sql ??
  (g.__sql = retryConnecting(
    postgres(process.env.DATABASE_URL || 'postgresql://localhost/missing', {
      prepare: false,
      ...FEW_CONNECTIONS,
      onnotice: () => {},
      ...FAIL_FAST,
    }),
  ));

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

// Every leads column except flyer_html (Thomas, 2026-12-10). A flyer's HTML carries its photo inside it
// (hundreds of KB), and pages re-read their leads every few seconds, so reading it with each lead used
// up Neon's 5 GB a month of data transfer and the database was switched off. Pages read the
// columns below plus has_flyer, and the flyer itself loads from /api/flyer/<ref> only when opened.
// The list is read from the database (cached 10 minutes), so a column added later is included.
let colsAt = 0;
/** @type {Promise<string[]> | null} */
let colsP = null;
async function leadColumnNames() {
  if (!colsP || Date.now() - colsAt > 10 * 60 * 1000) {
    colsAt = Date.now();
    const p = sql`select column_name from information_schema.columns
                  where table_schema = current_schema() and table_name = 'leads' and column_name <> 'flyer_html'
                  order by ordinal_position`.then((r) => r.map((x) => String(x.column_name)));
    p.catch(() => {
      if (colsP === p) colsP = null;
    });
    colsP = p;
  }
  return /** @type {Promise<string[]>} */ (colsP);
}

/** `select ${sql.unsafe(await leadCols())} from leads l`: every lead column but the flyer's HTML, and has_flyer.
 *  A string, not a query: an awaited query would run on its own. Only column names from the database go in it. */
export async function leadCols(alias = 'l') {
  const names = await leadColumnNames();
  const q = (/** @type {string} */ x) => `"${x.replace(/"/g, '""')}"`;
  const a = q(alias);
  // No leads table yet (a new database): the query itself then fails as a missing table.
  if (!names.length) return `${a}.*, false as has_flyer`;
  return `${names.map((c) => `${a}.${q(c)}`).join(', ')}, (${a}.flyer_html is not null) as has_flyer`;
}
