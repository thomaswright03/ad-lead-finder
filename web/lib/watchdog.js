import { sql } from './db';
import { mailOwner } from './mail';
import { ensureSchema } from './schema';
import { JOBS, SHOTS_LATE_H, dayName, jobState, leadDays, phoenix, phoenixDay, shotHours } from './statusCore';
import { appUrl } from './urls';

// Emails the owner when a scheduled job needs him: a run failed, the lead search's runs of a day
// (twice a day) saved fewer leads, added up, than the daily target, or a job has not run when it
// should have. A morning run below the target is not emailed on its own: the day is judged once its
// afternoon run is in. Each run is emailed about once
// (job_runs.alerted_at) and each missed job at most once a day (bot_settings 'watchdog:<job>').
// Started by every recorded run (POST /api/watchdog from leadfinder/runs.py), by Vercel's daily
// cron (GET /api/watchdog) and, at most every 30 minutes, while someone uses the app. It only
// reads the database and sends email to the owner; it never texts or charges anyone.
// Recorded runs that are not on a daily timetable (so not in JOBS), by their plain names.
const OTHER_JOBS = { orders: 'Flyer run for paid orders', golden: 'AI quality check (golden set)' };
const APP = () => appUrl({ self: true });

export async function watch(now = new Date(), send = mailOwner) {
  await ensureSchema();
  const lines = [];
  const found = await sql`select id, job, started_at, finished_at, result, leads, target, detail, url, counts from job_runs
                          where alerted_at is null and finished_at > now() - interval '2 days' and counts->>'paused' is null
                            and (result <> 'success' or (job = 'daily-leads' and (leads is null or (target is not null and leads < target))))
                          order by finished_at`;
  const { runs, quiet, short } = await belowTarget(found, now);
  for (const r of runs) {
    const name = JOBS[r.job]?.name || OTHER_JOBS[r.job] || r.job;
    lines.push(
      `${name}: the run at ${phoenix(r.finished_at)} ${r.result !== 'success' ? `ended in ${r.result}` : 'recorded no lead count, so the lead finder did not finish'}.${r.detail ? ` ${r.detail}` : ''}${r.url ? ` ${r.url}` : ''}`,
    );
  }
  for (const d of short) {
    const when = dayName(d.day, now);
    lines.push(
      `${JOBS['daily-leads'].name}: ${when === 'Today' || when === 'Yesterday' ? when.toLowerCase() : `on ${when}`} its ${d.runs === 1 ? 'one run' : `${d.runs} runs`} saved ${d.leads} leads to call, below the daily target of ${d.target}. ${d.last.detail || ''}`.trim(),
    );
  }
  // Rows of a day that met its target after all: nothing to tell, so they are not looked at again.
  if (quiet.length) await sql`update job_runs set alerted_at = now() where id in ${sql(quiet)}`;
  const alerted = [...runs.map((r) => r.id), ...short.flatMap((d) => d.ids)];
  const missed = [];
  for (const job of Object.keys(JOBS)) {
    const recent = await sql`select started_at, finished_at, result, url, detail, leads, counts from job_runs where job = ${job} order by finished_at desc limit 3`;
    if (!recent.length) continue; // never recorded yet: nothing to compare with
    const s = jobState(job, recent, now);
    if (!/^Missed/.test(s.detail)) continue;
    const key = `watchdog:${job}`;
    const [last] = await sql`select value from bot_settings where key = ${key}`;
    if (last && now.getTime() - new Date(last.value).getTime() < 23 * 3600000) continue;
    missed.push({ key, line: `${JOBS[job].name}: ${s.detail}` });
  }
  // Screenshots the owner texted that no run has read in SHOTS_LATE_H hours (during the run hours).
  if (shotHours(now)) {
    const [w] = await sql`select count(*)::int as n, min(created_at) as oldest from ad_shots
                          where status = 'new' and created_at < now() - make_interval(hours => ${SHOTS_LATE_H})`;
    const key = 'watchdog:ad-shots-waiting';
    const [last] = w.n ? await sql`select value from bot_settings where key = ${key}` : [];
    if (w.n && !(last && now.getTime() - new Date(last.value).getTime() < 23 * 3600000)) {
      missed.push({
        key,
        line: `${JOBS['ad-shots'].name}: ${w.n} screenshot text${w.n === 1 ? ' has' : 's have'} waited over ${SHOTS_LATE_H} hours to be read (the oldest since ${phoenix(w.oldest)}). Check the Ad screenshots runs on GitHub.`,
      });
    }
  }
  lines.push(...missed.map((m) => m.line));
  if (!lines.length) return { sent: false, problems: 0 };
  const sent = await send({
    subject: lines.length === 1 ? `Needs you: ${lines[0].split(':')[0]}` : `Needs you: ${lines.length} problems with the scheduled jobs`,
    text: `${lines.map((l) => `- ${l}`).join('\n\n')}\n\nThe status page shows every part of the business: ${APP()}/admin`,
  });
  if (sent) {
    if (alerted.length) await sql`update job_runs set alerted_at = now() where id in ${sql(alerted)}`;
    for (const m of missed) {
      await sql`insert into bot_settings (key, value) values (${m.key}, ${now.toISOString()}) on conflict (key) do update set value = excluded.value`;
    }
  }
  return { sent, problems: lines.length };
}

/**
 * Splits the runs to tell about: failed or unfinished runs (runs), lead-search days that ended below
 * the daily target (short: one per day, with the ids of its rows), and below-target rows whose day
 * met the target once its runs were added up (quiet). A row of a day still in progress (the
 * afternoon run is not in yet) is left for later.
 */
async function belowTarget(found, now = new Date()) {
  const runs = found.filter((r) => r.result !== 'success' || r.leads == null);
  const low = found.filter((r) => !runs.includes(r));
  if (!low.length) return { runs, quiet: [], short: [] };
  const daily = await sql`select started_at, finished_at, result, leads, target, counts, detail from job_runs
                          where job = 'daily-leads' and finished_at > now() - interval '4 days' order by finished_at desc`;
  return { runs, ...splitDays(low, leadDays(daily, now)) };
}

/** The below-target rows (low) sorted by their day (from leadDays): quiet ids and short days. */
export function splitDays(low, days) {
  const quiet = [];
  const short = new Map();
  for (const r of low) {
    const d = days.find((x) => x.day === phoenixDay(r.started_at || r.finished_at));
    if (!d || !d.complete) continue;
    if (d.leads >= d.target) quiet.push(r.id);
    else short.set(d.day, { ...d, ids: [...(short.get(d.day)?.ids || []), r.id] });
  }
  return { quiet, short: [...short.values()] };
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
