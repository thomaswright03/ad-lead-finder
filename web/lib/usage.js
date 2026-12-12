import { sql, safe, TZ } from './db';
import { ensureSchema } from './schema';
import { byWorkflow, monthStartUTC, runMinutes } from './usageRules';

// The Settings page's usage counters (rules in usageRules.js):
//   claudeUsage   tokens Claude used, per feature (leadfinder/usage.py saves them per run), and what the
//                 API key cost (rows with login 'api_key': a real bill, unlike the setup token)
//   metaUsage     requests the lead finder sent to Facebook in the rolling 24 hours, and the owner's maximum
//   githubMinutes GitHub Actions minutes this month, from GitHub's list of this repository's runs

/** @param {'day' | 'week' | 'month' | 'all'} p */
export async function claudeUsage(p) {
  await ensureSchema();
  const since = p === 'all' ? sql`true` : sql`at >= (date_trunc(${p}, now() at time zone ${TZ}) at time zone ${TZ})`;
  const rows = await safe(
    sql`select feature, sum(calls)::int as calls, sum(tokens_in)::bigint as tokens_in, sum(tokens_out)::bigint as tokens_out,
               sum(cost_usd)::float as cost,
               coalesce(sum(cost_usd) filter (where login = 'api_key'), 0)::float as paid,
               coalesce(sum(calls) filter (where login = 'api_key'), 0)::int as paid_calls
        from claude_usage where ${since} group by feature order by sum(tokens_in + tokens_out) desc`,
    [],
  );
  const [first] = await safe(sql`select min(at) as at from claude_usage`, [{ at: null }]);
  const list = rows.map((/** @type {Record<string, any>} */ r) => ({
    feature: r.feature,
    calls: r.calls,
    tokensIn: Number(r.tokens_in),
    tokensOut: Number(r.tokens_out),
    cost: Number(r.cost),
    paid: Number(r.paid),
    paidCalls: Number(r.paid_calls),
  }));
  const total = { calls: 0, tokensIn: 0, tokensOut: 0, cost: 0, paid: 0, paidCalls: 0 };
  for (const r of list) {
    total.calls += r.calls;
    total.tokensIn += r.tokensIn;
    total.tokensOut += r.tokensOut;
    total.cost += r.cost;
    total.paid += r.paid;
    total.paidCalls += r.paidCalls;
  }
  return { rows: list, total, since: first?.at ?? null };
}

export async function metaUsage() {
  await ensureSchema();
  const rows = await safe(sql`select at, n from meta_requests where at > now() - interval '24 hours' order by at`, []);
  const [setting] = await sql`select value from bot_settings where key = 'meta_max_24h'`;
  const max = Number.parseInt(setting?.value ?? '', 10);
  const [last] = await safe(
    sql`select finished_at, (counts->>'meta_requests')::int as n from job_runs
        where job = 'daily-leads' and counts ? 'meta_requests' order by finished_at desc limit 1`,
    [],
  );
  return {
    rows: rows.map((/** @type {Record<string, any>} */ r) => ({ at: r.at, n: Number(r.n) })),
    used: rows.reduce((/** @type {number} */ s, /** @type {Record<string, any>} */ r) => s + Number(r.n), 0),
    max: Number.isFinite(max) && max > 0 ? max : null,
    lastRun: last ? { at: last.finished_at, n: Number(last.n) } : null,
  };
}

/** @param {number | null} max  null = no limit */
export async function setMetaMax(max) {
  await ensureSchema();
  const value = max ? String(max) : '';
  await sql`insert into bot_settings (key, value) values ('meta_max_24h', ${value}) on conflict (key) do update set value = excluded.value`;
}

const PAGE = 100;
const MAX_PAGES = 30; // 3,000 runs in a month is far above what this repository starts
const NEW_RUNS_PER_VISIT = 120; // runs whose jobs are asked per page visit; the rest are counted on the next visit
const AT_ONCE = 12;

/**
 * This month's GitHub Actions minutes (UTC month, as GitHub counts them). Needs GITHUB_REPO and
 * GITHUB_DISPATCH_TOKEN (the Actions-read token the app already uses to start runs). Each finished run's
 * jobs are asked from GitHub once and kept in github_run_minutes. Never throws: { error } says what went wrong.
 * @param {{ get?: typeof fetch }} [opts]
 * @returns {Promise<{ error: string } | { error: null, minutes: number, runs: number, byWorkflow: { name: string, minutes: number, runs: number }[], waiting: number, since: string, visibility: string | null }>}
 */
export async function githubMinutes({ get = fetch } = {}) {
  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!repo || !token) return { error: 'Add GITHUB_REPO and GITHUB_DISPATCH_TOKEN in this app’s Vercel settings to see GitHub minutes (they also make the bot answer quickly).' };
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ad-lead-finder', Authorization: `Bearer ${token}` };
  /** @param {string} path */
  const ask = async (path) => {
    const res = await get(`https://api.github.com/repos/${repo}${path}`, { headers, signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  };
  const since = monthStartUTC();
  try {
    await ensureSchema();
    const list = `/actions/runs?created=%3E%3D${since}&status=completed&per_page=${PAGE}`;
    const first = await ask(`${list}&page=1`);
    const pages = Math.min(Math.ceil((first.total_count || 0) / PAGE), MAX_PAGES);
    const rest = await Promise.all(Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => ask(`${list}&page=${i + 2}`)));
    const runs = [first, ...rest].flatMap((p) => p.workflow_runs || []);
    const known = new Set((await sql`select run_id::text as id from github_run_minutes where created_at >= ${since}`).map((/** @type {Record<string, any>} */ r) => r.id));
    const fresh = runs.filter((r) => !known.has(String(r.id)));
    const now = fresh.slice(0, NEW_RUNS_PER_VISIT);
    for (let i = 0; i < now.length; i += AT_ONCE) {
      await Promise.all(
        now.slice(i, i + AT_ONCE).map(async (r) => {
          const jobs = await ask(`/actions/runs/${r.id}/jobs?filter=all&per_page=100`);
          const minutes = runMinutes(jobs.jobs || []);
          await sql`insert into github_run_minutes (run_id, workflow, created_at, minutes)
                    values (${r.id}, ${r.name || 'Other'}, ${r.created_at}, ${minutes}) on conflict (run_id) do nothing`;
        }),
      );
    }
    const rows = await sql`select workflow, minutes from github_run_minutes where created_at >= ${since}`;
    const repoInfo = await ask('').catch(() => null);
    const list2 = rows.map((/** @type {Record<string, any>} */ r) => ({ workflow: String(r.workflow), minutes: Number(r.minutes) }));
    return {
      minutes: list2.reduce((/** @type {number} */ s, /** @type {{ minutes: number }} */ r) => s + r.minutes, 0),
      runs: list2.length,
      byWorkflow: byWorkflow(list2),
      waiting: fresh.length - now.length,
      since,
      visibility: repoInfo?.visibility ?? null,
      error: null,
    };
  } catch (e) {
    console.error('Settings: GitHub minutes:', e.message);
    return { error: `GitHub could not be asked right now (${e.message}). Try again in a few minutes.` };
  }
}
