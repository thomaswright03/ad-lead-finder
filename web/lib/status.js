import { sql } from './db';
import { mailOn } from './mail';
import { ensureSchema } from './schema';
import { appRows, assemble, databaseRows, remoteRows } from './statusCore';
import { twilioOn } from './twilio';
import { logged } from './log.js';

// The calling app's half of /admin: the checks only this app can make. The shared rows come from
// lib/statusCore.js (the same file as the order site's) and the site's own rows from the site.
const SITE = () => (process.env.SITE_URL || 'https://wrightaisolutions.org').replace(/\/$/, '');

const CHECKS = {
  // Calls are logged in the database, behind this app's sign-in.
  calls: async () => {
    if (!process.env.APP_PASSWORD) return { status: 'down', detail: 'No one can sign in: the APP_PASSWORD setting is missing on the calling app.' };
    await ensureSchema();
    const [r] = await sql`select max(created_at) as at, count(*) filter (where created_at > now() - interval '7 days')::int as week from activities`;
    return { status: 'ok', last_success: r.at ? new Date(r.at).toISOString() : null, detail: `Calls can be saved. ${r.week === 1 ? "1 call or note was" : `${r.week} calls or notes were`} logged in the last 7 days.` };
  },
  alerts_app: async () => (mailOn()
    ? { status: 'ok', detail: 'Order, crisis, missed-run and daily-report emails can go out.' }
    : { status: 'down', detail: 'RESEND_API_KEY, EMAIL_FROM or BOT_ALERT_TO is missing on the calling app, so you get no alert emails.' }),
  // Read-only: asks Twilio about the account, sends nothing.
  twilio: async () => {
    if (!twilioOn()) return { status: 'down', detail: 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN or TWILIO_FROM is missing, so no texts can go out.' };
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, {
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` }, cache: 'no-store',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { status: 'down', detail: `Twilio refused the account details (${json.message || res.status}). Check the Twilio settings.` };
    if (json.status !== 'active') return { status: 'down', detail: `The Twilio account is ${json.status}. Texts can't go out until it is active.` };
    return { status: 'ok', detail: 'The Twilio account is active.' };
  },
  signin_app: async () => (process.env.APP_PASSWORD
    ? { status: 'ok', detail: 'The app password is set; people sign in with their own passwords.' }
    : { status: 'down', detail: 'APP_PASSWORD is missing, so nobody can sign in.' }),
  version_app: async () => {
    const sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
    const at = process.env.BUILT_AT;
    if (!sha) return { status: 'unknown', detail: 'Not running on Vercel, so there is no deployed version.' };
    const when = at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
    return { status: 'ok', last_success: at || null, detail: `Version ${sha}, live since ${when}: ${(process.env.VERCEL_GIT_COMMIT_MESSAGE || '').split('\n')[0].slice(0, 90)}` };
  },
};

/** This app's own rows only (what the order site asks for). */
export const localStatus = async (now = new Date()) => assemble('Lead calls (calling app)', await appRows('web', CHECKS, now), now);

/** Everything: the shared rows, this app's rows and the order site's rows. */
export async function fullStatus(now = new Date()) {
  await ensureSchema().catch(logged('status: ensureSchema()', {}));
  const [shared, mine, site] = await Promise.all([databaseRows(sql, now), appRows('web', CHECKS, now), remoteRows('site', SITE(), now)]);
  return assemble('Wright AI Solutions: lead calls, texting bot and order site', [...shared, ...mine, ...site], now);
}
