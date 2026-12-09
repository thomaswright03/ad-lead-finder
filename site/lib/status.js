import { dbOn, sql, tables } from './db';
import { alerts, database, email, flyerRuns, orders, SETTINGS, stripeKey, stripeWebhook, timed } from './health';
import { appRows, assemble, databaseRows, otherAppUrl, remoteRows, tokenProblem } from './statusCore';

// The order site's half of /admin: the checks only this site can make (Stripe, Resend, the GitHub
// flyer runs). The shared rows come from lib/statusCore.js (the same file as the calling app's) and
// the calling app's own rows from the calling app.
const APP = () => otherAppUrl(process.env.CALLING_APP_URL, 'https://lead-calls-parkless.vercel.app');
const WORD = { ok: 'ok', warn: 'warning', fail: 'down', off: 'down' };
const asRow = (r, extra = {}) => ({ status: WORD[r.level] || 'unknown', detail: r.detail, ...extra });

async function checksOnce() {
  const [stripe, webhook, mail, runs, ord, db] = await Promise.all([timed(stripeKey), timed(stripeWebhook), timed(email), timed(flyerRuns), timed(orders), timed(database)]);
  const paid =
    (ord.recent || [])
      .filter((o) => o.status === 'paid')
      .map((o) => o.paidAt || o.createdAt)
      .sort()
      .pop() || null;
  const owner = alerts();
  const checks = {
    orders: async () => asRow(stripe, { last_success: paid, detail: `${stripe.detail}${paid ? '' : ' No paid order yet.'}` }),
    webhook: async () => asRow(webhook),
    github: async () => asRow(runs, { last_run: runs.runs?.[0]?.at || null, last_success: runs.runs?.find((r) => r.conclusion === 'success')?.at || null }),
    resend: async () => {
      const r = asRow(mail);
      return r.status === 'ok' && owner.level !== 'ok' ? { status: 'warning', detail: `${mail.detail} ${owner.detail}` } : r;
    },
    signin_site: async () =>
      process.env.APP_PASSWORD && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD
        ? { status: 'ok', detail: 'The orders inbox and this status page each have their own sign-in.' }
        : {
            status: 'down',
            detail: `Missing: ${[!process.env.APP_PASSWORD && 'the orders inbox password (APP_PASSWORD)', !(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) && 'the admin sign-in (ADMIN_USER, ADMIN_PASSWORD)'].filter(Boolean).join(' and ')}.`,
          },
    version_site: async () => {
      const sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
      const at = process.env.BUILT_AT;
      if (!sha) return { status: 'unknown', detail: 'Not running on Vercel, so there is no deployed version.' };
      const when = at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
      return { status: 'ok', last_success: at || null, detail: `Version ${sha}, live since ${when}: ${(process.env.VERCEL_GIT_COMMIT_MESSAGE || '').split('\n')[0].slice(0, 90)}` };
    },
  };
  return { checks, extras: { stats: ord.stats || {}, recent: ord.recent || [], runs: runs.runs || [], database: db } };
}

/** This site's own rows only (what the calling app asks for). */
export async function localStatus(now = new Date()) {
  const { checks } = await checksOnce();
  return assemble('Wright AI Solutions order site', await appRows('site', checks, now), now);
}

/** Everything on one page, plus the order numbers and flyer runs the admin page shows below. */
export async function fullStatus(now = new Date()) {
  if (dbOn()) await tables().catch((e) => console.error('Status: database not ready:', e.message));
  const { checks, extras } = await checksOnce();
  const [shared, mine, app] = await Promise.all([databaseRows(sql, now), appRows('site', checks, now), remoteRows('web', APP(), now)]);
  return {
    status: assemble('Wright AI Solutions: order site, lead calls and texting bot', [...shared, ...mine, ...app], now),
    extras: {
      ...extras,
      settings: SETTINGS.map(([key, use, optional]) => ({
        key,
        use,
        optional: Boolean(optional),
        set: Boolean(process.env[key]),
        problem: key === 'ADMIN_STATUS_TOKEN' ? tokenProblem() : '',
      })),
    },
  };
}
