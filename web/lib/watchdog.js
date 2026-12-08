import { sql } from './db';
import { mailOwner } from './mail';
import { ensureSchema } from './schema';
import { JOBS, jobState, phoenix } from './statusCore';

// Emails the owner when a scheduled job needs him: a run failed, the daily lead run saved fewer
// leads than its target, or a job has not run when it should have. Each run is emailed about once
// (job_runs.alerted_at) and each missed job at most once a day (bot_settings 'watchdog:<job>').
// Started by every recorded run (POST /api/watchdog from leadfinder/runs.py), by Vercel's daily
// cron (GET /api/watchdog) and, at most every 30 minutes, while someone uses the app. It only
// reads the database and sends email to the owner; it never texts or charges anyone.
// Recorded runs that are not on a daily timetable (so not in JOBS), by their plain names.
const OTHER_JOBS = { orders: 'Flyer run for paid orders', golden: 'AI quality check (golden set)' };
const APP = () => (process.env.APP_URL || process.env.CALLING_APP_URL || 'https://lead-calls-parkless.vercel.app').replace(/\/$/, '');

export async function watch(now = new Date(), send = mailOwner) {
  await ensureSchema();
  const lines = [];
  const runs = await sql`select id, job, finished_at, result, leads, target, detail, url, counts from job_runs
                         where alerted_at is null and finished_at > now() - interval '2 days'
                           and (result <> 'success' or (job = 'daily-leads' and (leads is null or (target is not null and leads < target))))
                         order by finished_at`;
  for (const r of runs) {
    const name = JOBS[r.job]?.name || OTHER_JOBS[r.job] || r.job;
    lines.push(r.result !== 'success' || r.leads == null
      ? `${name}: the run at ${phoenix(r.finished_at)} ${r.result !== 'success' ? `ended in ${r.result}` : 'recorded no lead count, so the lead finder did not finish'}.${r.detail ? ` ${r.detail}` : ''}${r.url ? ` ${r.url}` : ''}`
      : `${name}: saved ${r.leads} leads to call at ${phoenix(r.finished_at)}, below the daily target of ${r.target}. ${r.detail || ''}`.trim());
  }
  const missed = [];
  for (const job of Object.keys(JOBS)) {
    const recent = await sql`select started_at, finished_at, result, url, detail, leads, counts from job_runs where job = ${job} order by finished_at desc limit 3`;
    if (!recent.length) continue;   // never recorded yet: nothing to compare with
    const s = jobState(job, recent, now);
    if (!/^Missed/.test(s.detail)) continue;
    const key = `watchdog:${job}`;
    const [last] = await sql`select value from bot_settings where key = ${key}`;
    if (last && now.getTime() - new Date(last.value).getTime() < 23 * 3600000) continue;
    missed.push({ key, line: `${JOBS[job].name}: ${s.detail}` });
  }
  lines.push(...missed.map((m) => m.line));
  if (!lines.length) return { sent: false, problems: 0 };
  const sent = await send({
    subject: lines.length === 1 ? `Needs you: ${lines[0].split(':')[0]}` : `Needs you: ${lines.length} problems with the scheduled jobs`,
    text: `${lines.map((l) => `- ${l}`).join('\n\n')}\n\nThe status page shows every part of the business: ${APP()}/admin`,
  });
  if (sent) {
    if (runs.length) await sql`update job_runs set alerted_at = now() where id in ${sql(runs.map((r) => r.id))}`;
    for (const m of missed) {
      await sql`insert into bot_settings (key, value) values (${m.key}, ${now.toISOString()}) on conflict (key) do update set value = excluded.value`;
    }
  }
  return { sent, problems: lines.length };
}

/** At most every 30 minutes, from page views. Never throws. */
export async function watchNow() {
  try {
    await ensureSchema();
    const [last] = await sql`select value from bot_settings where key = 'watchdog:last'`;
    if (last && Date.now() - new Date(last.value).getTime() < 30 * 60000) return;
    await sql`insert into bot_settings (key, value) values ('watchdog:last', ${new Date().toISOString()}) on conflict (key) do update set value = excluded.value`;
    await watch();
  } catch (e) {
    console.error('Missed-run check failed:', e.message);
  }
}
