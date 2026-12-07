// Live checks for /admins. Every check runs on each page load, has its own time limit,
// and never shows a secret: only whether a setting exists and what the service says back.
import { dbOn, sql, tables } from './db';
import { listOrders } from './store';

const LIMIT_MS = 6000;
const ok = (detail, extra) => ({ level: 'ok', detail, ...extra });
const warn = (detail, extra) => ({ level: 'warn', detail, ...extra });
const fail = (detail, extra) => ({ level: 'fail', detail, ...extra });
const off = (detail, extra) => ({ level: 'off', detail, ...extra });

async function timed(fn) {
  const t = Date.now();
  try {
    const r = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`no answer in ${LIMIT_MS / 1000}s`)), LIMIT_MS))]);
    return { ...r, ms: Date.now() - t };
  } catch (e) {
    return { ...fail(e.message || String(e)), ms: Date.now() - t };
  }
}

async function getJson(url, headers) {
  let res;
  try {
    res = await fetch(url, { headers, cache: 'no-store' });
  } catch (e) {
    throw new Error(`Couldn\u2019t reach ${new URL(url).host}: ${e.cause?.code || e.message}`);
  }
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

// ---- individual checks ----

async function database() {
  if (!dbOn()) return off('DATABASE_URL is not set, so orders are saved as files (fine only on your own computer).');
  await tables();
  const [r] = await sql`select count(*)::int as n from orders`;
  return ok(`Connected. ${r.n} order${r.n === 1 ? '' : 's'} stored.`);
}

const stripeHeaders = () => ({ Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` });

async function stripeKey() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return off('STRIPE_SECRET_KEY is not set, so customers can’t pay by card.');
  const mode = key.includes('_live_') ? 'live' : 'test';
  const { res, json } = await getJson('https://api.stripe.com/v1/balance', stripeHeaders());
  if (!res.ok) return fail(`Stripe rejected the key: ${json.error?.message || res.status}`);
  const pending = (json.pending || []).find((b) => b.currency === 'usd')?.amount ?? 0;
  const avail = (json.available || []).find((b) => b.currency === 'usd')?.amount ?? 0;
  const money = (c) => `$${(c / 100).toFixed(2)}`;
  const detail = `Key works (${mode} mode). Balance ${money(avail)} available, ${money(pending)} pending.`;
  return mode === 'live' ? ok(detail) : warn(`${detail} Test mode takes no real money.`);
}

async function stripeWebhook() {
  if (!process.env.STRIPE_SECRET_KEY) return off('Needs Stripe first.');
  const secret = Boolean(process.env.STRIPE_WEBHOOK_SECRET);
  const { res, json } = await getJson('https://api.stripe.com/v1/webhook_endpoints?limit=100', stripeHeaders());
  if (!res.ok) {
    return secret ? warn(`STRIPE_WEBHOOK_SECRET is set, but the key can’t list webhooks to confirm it: ${json.error?.message || res.status}`)
      : fail('STRIPE_WEBHOOK_SECRET is not set, so paid orders depend on the customer returning to the site.');
  }
  const hook = (json.data || []).find((w) => (w.url || '').endsWith('/api/stripe/webhook'));
  if (!hook) return fail('No Stripe webhook points at /api/stripe/webhook.');
  const events = hook.enabled_events || [];
  const listens = events.includes('*') || events.includes('checkout.session.completed');
  if (hook.status !== 'enabled') return fail(`The webhook to ${hook.url} is ${hook.status}.`);
  if (!listens) return fail(`The webhook to ${hook.url} doesn’t send checkout.session.completed.`);
  if (!secret) return fail('The webhook exists, but STRIPE_WEBHOOK_SECRET is not set, so the site can’t trust it.');
  return ok(`Enabled, sending checkout.session.completed to ${hook.url}.`);
}

async function email() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return off('RESEND_API_KEY or EMAIL_FROM is not set, so flyers and alerts can’t be emailed.');
  const domain = (from.match(/@([^>\s]+)/) || [])[1]?.toLowerCase();
  const { res, json } = await getJson('https://api.resend.com/domains', { Authorization: `Bearer ${key}` });
  if (res.status === 401 && /restricted/i.test(json.name || json.message || '')) {
    return warn(`The key works for sending only, so the domain status can’t be checked from here. Sending from ${domain}.`);
  }
  if (!res.ok) return fail(`Resend rejected the key: ${json.message || res.status}`);
  const d = (json.data || []).find((x) => x.name?.toLowerCase() === domain);
  if (!d) return fail(`${domain} is not added in Resend, so emails from ${from} will fail.`);
  if (d.status !== 'verified') return fail(`${domain} is ${d.status} in Resend, not verified.`);
  return ok(`${domain} is verified. Sending from ${from}.`);
}

function alerts() {
  if (!process.env.ORDER_ALERT_TO) return off('ORDER_ALERT_TO is not set, so you get no email when an order is paid.');
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) return warn('ORDER_ALERT_TO is set, but email isn’t, so alerts can’t go out.');
  return ok('Paid-order and flyer-ready alerts are on.');
}

async function flyerRuns() {
  const repo = process.env.GITHUB_REPO;
  const tok = process.env.GITHUB_DISPATCH_TOKEN;
  if (!repo || !tok) return { ...off('GITHUB_REPO or GITHUB_DISPATCH_TOKEN is not set, so flyers wait for the daily run.'), runs: [] };
  const { res, json } = await getJson(
    `https://api.github.com/repos/${repo}/actions/workflows/daily-leads.yml/runs?per_page=8`,
    { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'flyer-site' },
  );
  if (!res.ok) return { ...fail(`GitHub rejected the token: ${json.message || res.status}. Paid orders can’t start a flyer run.`), runs: [] };
  const runs = (json.workflow_runs || []).map((r) => ({
    id: r.id, url: r.html_url, event: r.event, status: r.status, conclusion: r.conclusion, at: r.run_started_at || r.created_at,
  }));
  const last = runs.find((r) => r.status === 'completed');
  if (!last) return { ...ok('Token works. No finished runs yet.'), runs };
  if (last.conclusion !== 'success') return { ...fail(`Token works, but the last finished run ended in ${last.conclusion}.`), runs };
  return { ...ok('Token works and the last finished run succeeded.'), runs };
}

async function orders() {
  const all = await listOrders();
  const now = Date.now();
  const age = (d) => (now - new Date(d).getTime()) / 3600000;
  const paid = all.filter((o) => o.status === 'paid');
  const stuck = paid.filter((o) => !o.flyer && age(o.paidAt || o.createdAt) > 1);
  const failed = all.filter((o) => o.flyer?.status === 'failed');
  const needsPhoto = all.filter((o) => o.flyer?.status === 'needs_photo');
  const toSend = all.filter((o) => o.flyer?.status === 'done' && !o.sentAt);
  const stats = {
    day: all.filter((o) => age(o.createdAt) < 24).length,
    week: all.filter((o) => age(o.createdAt) < 168).length,
    paidWeek: paid.filter((o) => age(o.paidAt || o.createdAt) < 168).length,
    revenueWeek: paid.filter((o) => age(o.paidAt || o.createdAt) < 168).reduce((s, o) => s + (Number(o.price) || 0), 0),
    stuck: stuck.length, failed: failed.length, needsPhoto: needsPhoto.length, toSend: toSend.length,
  };
  const problems = [
    stuck.length && `${stuck.length} paid order${stuck.length === 1 ? ' has' : 's have'} had no flyer for over an hour`,
    failed.length && `${failed.length} flyer${failed.length === 1 ? '' : 's'} failed`,
  ].filter(Boolean);
  const notes = [
    needsPhoto.length && `${needsPhoto.length} need${needsPhoto.length === 1 ? 's' : ''} a photo from the customer`,
    toSend.length && `${toSend.length} finished flyer${toSend.length === 1 ? ' is' : 's are'} waiting to be sent`,
  ].filter(Boolean);
  const detail = [...problems, ...notes].join('. ') || 'Nothing waiting on you.';
  const result = problems.length ? fail(detail) : notes.length ? warn(detail) : ok(detail);
  return { ...result, stats, recent: all.slice(0, 10) };
}

const SETTINGS = [
  ['DATABASE_URL', 'Database'], ['STRIPE_SECRET_KEY', 'Card payments'], ['STRIPE_WEBHOOK_SECRET', 'Stripe webhook'],
  ['RESEND_API_KEY', 'Email'], ['EMAIL_FROM', 'Email sender'], ['EMAIL_REPLY_TO', 'Email replies', true],
  ['ORDER_ALERT_TO', 'Owner alerts'], ['GITHUB_REPO', 'Flyer runs'], ['GITHUB_DISPATCH_TOKEN', 'Flyer runs'],
  ['SITE_URL', 'Stripe return links'], ['APP_PASSWORD', 'Orders inbox login'], ['ADMIN_USER', 'This page’s login'],
  ['ADMIN_PASSWORD', 'This page’s login'],
];

export async function runChecks() {
  const [db, stripe, webhook, mail, runs, ord] = await Promise.all([
    timed(database), timed(stripeKey), timed(stripeWebhook), timed(email), timed(flyerRuns), timed(orders),
  ]);
  const checks = [
    { name: 'Database', ...db },
    { name: 'Card payments (Stripe)', ...stripe },
    { name: 'Stripe webhook', ...webhook },
    { name: 'Email (Resend)', ...mail },
    { name: 'Owner alerts', ...alerts() },
    { name: 'Flyer maker (GitHub)', ...runs },
    { name: 'Orders', ...ord },
  ];
  const rank = { fail: 3, warn: 2, off: 1, ok: 0 };
  const worst = checks.reduce((w, c) => (rank[c.level] > rank[w] ? c.level : w), 'ok');
  return {
    checkedAt: new Date().toISOString(),
    overall: worst,
    checks,
    runs: runs.runs || [],
    stats: ord.stats,
    recent: ord.recent || [],
    settings: SETTINGS.map(([key, use, optional]) => ({ key, use, optional: Boolean(optional), set: Boolean(process.env[key]) })),
    deploy: {
      env: process.env.VERCEL_ENV || process.env.NODE_ENV,
      commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7),
      message: process.env.VERCEL_GIT_COMMIT_MESSAGE || '',
    },
  };
}
