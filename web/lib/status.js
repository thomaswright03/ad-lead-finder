import { sql } from './db';
import { mailOn } from './mail';
import { ensureSchema } from './schema';
import { appRows, assemble, databaseRows, emailWebhookState, leadEmailsState, otherAppUrl, plainError, remoteRows } from './statusCore';
import { paused } from './settings';
import { twilioOn } from './twilio';
import { telnyxAccount, telnyxOn } from './telnyx';
import { logged } from './log.js';

// The calling app's half of /admin: the checks only this app can make. The shared rows come from
// lib/statusCore.js (the same file as the order site's) and the site's own rows from the site.
const SITE = () => otherAppUrl(process.env.SITE_URL, 'https://wrightaisolutions.org');

/** What Twilio says about the account: read-only, sends nothing. */
async function twilioAccount() {
  if (telnyxOn()) return telnyxAccount(); // TEXT_PROVIDER=telnyx: the texting account is Telnyx's
  if (!twilioOn()) return { status: 'down', detail: 'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN or TWILIO_FROM is missing, so no texts can go out.' };
  const sid = process.env.TWILIO_ACCOUNT_SID;
  let res;
  try {
    res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}.json`, {
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    });
  } catch (e) {
    return { status: 'down', detail: `Twilio did not answer: ${plainError(e)}.` };
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { status: 'down', detail: `Twilio refused the account details (${json.message || res.status}). Check the Twilio settings.` };
  if (json.status !== 'active') return { status: 'down', detail: `The Twilio account is ${json.status}. Texts can't go out until it is active.` };
  return { status: 'ok', live: true, detail: 'The Twilio account is active.' };
}

const CHECKS = {
  // Calls are logged in the database, behind this app's sign-in.
  calls: async () => {
    if (!process.env.APP_PASSWORD) return { status: 'down', detail: 'No one can sign in: the APP_PASSWORD setting is missing on the calling app.' };
    await ensureSchema();
    const [r] = await sql`select max(created_at) as at, count(*) filter (where created_at > now() - interval '7 days')::int as week from activities`;
    return {
      status: 'ok',
      last_success: r.at ? new Date(r.at).toISOString() : null,
      detail: `Calls can be saved. ${r.week === 1 ? '1 call or note was' : `${r.week} calls or notes were`} logged in the last 7 days.`,
    };
  },
  alerts_app: async () =>
    mailOn()
      ? { status: 'ok', detail: 'Order, crisis, missed-run and daily-report emails can go out.' }
      : { status: 'down', detail: 'RESEND_API_KEY, EMAIL_FROM or BOT_ALERT_TO is missing on the calling app, so you get no alert emails.' },
  // Read-only: asks Twilio about the account, sends nothing.
  twilio: () => twilioAccount(),
  // Important: the texts after a call (the first text, the examples, bot replies, the pay link) can
  // go out. Down when Twilio is missing, refuses us or is not active, or when the last text anyone
  // tried to send failed and none has gone out since. Sends nothing.
  texting: async () => {
    const account = await twilioAccount();
    await ensureSchema();
    const rows = Object.fromEntries((await sql`select key, value from bot_settings where key in ('text_send_ok', 'text_send_failed')`).map((r) => [r.key, r.value]));
    const ok = rows.text_send_ok || null;
    let failed = null;
    try {
      failed = rows.text_send_failed ? JSON.parse(rows.text_send_failed) : null;
    } catch {
      failed = null;
    }
    const base = { last_success: ok };
    if (account.status !== 'ok') return { ...base, status: 'down', detail: `No text can go out to a lead: ${account.detail}` };
    const recent = failed && Date.now() - new Date(failed.at).getTime() < 24 * 3600 * 1000;
    if (recent && (!ok || new Date(failed.at) > new Date(ok))) {
      return {
        ...base,
        status: 'down',
        detail: `The last text${failed.by ? ` ${failed.by}` : ''} tried to send failed (${failed.why}) and none has gone out since. Try one from a lead; if it fails again, check Twilio.`,
      };
    }
    return { ...base, status: 'ok', detail: ok ? 'Twilio is active and the last text went out.' : 'Twilio is active. No text has been sent yet.' };
  },
  // Important: emails to leads (the "Requested an email" button, the email bot and its nudges).
  // Reads the emails table and this app's settings; sends nothing.
  emails: async () => {
    await ensureSchema();
    const [d] = await sql`select
        count(*) filter (where status = 'queued' and created_at < now() - interval '30 minutes')::int as stuck,
        max(created_at) filter (where status = 'sent') as last_sent,
        max(created_at) filter (where status = 'failed') as last_failed,
        (select error from emails where direction = 'out' and status = 'failed' order by created_at desc limit 1) as failed_why,
        count(*) filter (where delivery = 'bounced' and created_at > now() - interval '7 days')::int as bounced
      from emails where direction = 'out'`;
    const env = {
      ready: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
      postal: Boolean(String(process.env.EMAIL_POSTAL_ADDRESS || '').trim()),
      paused: await paused(),
    };
    return leadEmailsState(env, d);
  },
  // Key: Resend's webhook (/api/email/inbound) brings replies and delivered/bounced reports.
  email_webhook: async () => {
    await ensureSchema();
    const [d] = await sql`select
        count(*) filter (where direction = 'out' and status = 'sent' and resend_id is not null and created_at < now() - interval '1 hour')::int as sent,
        count(*) filter (where direction = 'out' and status = 'sent' and delivery is not null and created_at < now() - interval '1 hour')::int as reported,
        max(created_at) filter (where direction = 'in') as last_in
      from emails where created_at > now() - interval '7 days'`;
    return emailWebhookState({ secret: Boolean(process.env.RESEND_WEBHOOK_SECRET) }, d);
  },
  signin_app: async () =>
    process.env.APP_PASSWORD
      ? { status: 'ok', live: true, detail: 'The app password is set; people sign in with their own passwords.' }
      : { status: 'down', detail: 'APP_PASSWORD is missing, so nobody can sign in.' },
  version_app: async () => {
    const sha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
    const at = process.env.BUILT_AT;
    if (!sha) return { status: 'unknown', detail: 'Not running on Vercel, so there is no deployed version.' };
    const when = at ? new Date(at).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
    return { status: 'ok', last_success: at || null, detail: `Version ${sha}, live since ${when}: ${(process.env.VERCEL_GIT_COMMIT_MESSAGE || '').split('\n')[0].slice(0, 90)}` };
  },
};

/** This app's own rows only (what the order site asks for). */
export const localStatus = async (now = new Date()) => assemble('Wright AI Flyer Service (calling app)', await appRows('web', CHECKS, now), now);

/** Everything: the shared rows, this app's rows and the order site's rows. */
export async function fullStatus(now = new Date()) {
  await ensureSchema().catch(logged('status: ensureSchema()', {}));
  const [shared, mine, site] = await Promise.all([databaseRows(sql, now), appRows('web', CHECKS, now), remoteRows('site', SITE(), now)]);
  return assemble('Wright AI Flyer Service', [...shared, ...mine, ...site], now);
}
