// Made by scripts/sync-shared.mjs from shared/statusCore.js at the top of the repository. Do not edit here:
// change shared/statusCore.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
import { logged } from './log.js';
// The /admin status page's common half, the same in both apps (copied into web/lib and site/lib by
// scripts/sync-shared.mjs; a test fails when a copy differs). Everything here reads the shared
// database only: recorded runs of the scheduled jobs (job_runs, written by leadfinder/runs.py),
// orders, texts and settings. Each app adds the checks only it can make (Twilio in the calling app,
// Stripe and Resend in the order site) and reads the other app's with ADMIN_STATUS_TOKEN.
// Nothing here sends a message, charges anyone or writes business data.

export const STATUS = { ok: 'OK', warning: 'Warning', down: 'Down', unknown: 'Unknown' };
export const TIERS = { important: 'Important', key: 'Key', basic: 'Basic' };
const RANK = { ok: 0, unknown: 1, warning: 2, down: 3 };
export const TZ = 'America/Phoenix';
const HOUR = 3600000;
const LIMIT_MS = 6000;

/** "Dec 8, 9:17 AM" in Phoenix time, or "never". */
export const phoenix = (t) => (t ? new Date(t).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never');
const iso = (t) => (t ? new Date(t).toISOString() : null);
const ago = (t, now) => {
  const h = (now.getTime() - new Date(t).getTime()) / HOUR;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

// The scheduled jobs: when GitHub starts them (UTC, from the workflow files) and how long after a
// start time a finished run must be on record before the job counts as missed.
export const JOBS = {
  // Twice a day (6:17 AM and 2:17 PM Phoenix); the daily target is per day, added up across both runs.
  'daily-leads': {
    name: 'Lead search, twice a day (Meta Ad Library)',
    slots: [
      [13, 17],
      [21, 17],
    ],
    graceH: 3,
  },
  'text-bot': {
    name: 'Texting bot run (hourly 8 AM to 7 PM, every 2 hours at night)',
    slots: [...[15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2].map((h) => [h, 7]), ...[4, 6, 8, 10, 12, 14].map((h) => [h, 37])],
    graceH: 2,
  },
  'bot-daily': { name: 'Daily bot report', slots: [[14, 40]], graceH: 3 },
  'db-backup': { name: 'Nightly database copy', slots: [[10, 30]], graceH: 3 },
  // .github/workflows/ad-shots.yml: every 3 hours at :37, 7 AM to 7 PM Phoenix (also started by each texted picture).
  'ad-shots': { name: 'Leads from ad screenshots (every 3 hours, 7 AM to 7 PM)', slots: [14, 17, 20, 23, 2].map((h) => [h, 37]), graceH: 2 },
};

/** Texted screenshots still waiting this long are a problem (the every-3-hours run should have read them). */
export const SHOTS_LATE_H = 2;

/**
 * The "Leads from ad screenshots" row: the job's own state (s, from jobState), the screenshots still
 * waiting (waiting) and how many of them have waited over SHOTS_LATE_H hours (late). Down when the
 * last run failed or was missed; Warning when a screenshot has waited too long.
 */
export function shotsState(s, { waiting = 0, late = 0, oldest = null } = {}, now = new Date()) {
  const wait = waiting ? ` ${waiting} screenshot text${waiting === 1 ? ' is' : 's are'} waiting to be read.` : ' No screenshots are waiting.';
  if (s.status === 'down') return { ...s, detail: `${s.detail}${wait}` };
  if (late)
    return {
      ...s,
      status: 'warning',
      detail: `${late} screenshot text${late === 1 ? ' has' : 's have'} waited over ${SHOTS_LATE_H} hours to be read (the oldest since ${phoenix(oldest)}). Check the Ad screenshots runs on GitHub.${s.detail ? ` Last run: ${s.detail}` : ''}`,
    };
  if (s.status === 'unknown') return { ...s, detail: `${s.detail}${wait}` };
  return { ...s, detail: `${s.detail ? `Last run: ${s.detail}` : 'The last run worked.'}${wait}` };
}

/**
 * True when a screenshot waiting over SHOTS_LATE_H hours means something is wrong: the runs are
 * hourly from 7:37 AM to 8:37 PM Phoenix, so from 8 AM (after the first run) to 10 PM.
 */
export const shotHours = (now = new Date()) => {
  const h = Number(now.toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }));
  return h >= 8 && h < 22;
};

function slotsAround(job, now) {
  const out = [];
  const d0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const day of [-2, -1, 0, 1]) for (const [h, m] of JOBS[job].slots) out.push(new Date(d0 + day * 24 * HOUR + h * HOUR + m * 60000));
  return out.sort((a, b) => a.getTime() - b.getTime());
}
/** The next time GitHub is due to start this job. */
export const nextRun = (job, now = new Date()) => slotsAround(job, now).find((s) => s > now) || null;
/** The latest start time whose run should be on record by now (start + grace), or null. */
export const dueSlot = (job, now = new Date()) =>
  slotsAround(job, now)
    .filter((s) => s.getTime() + JOBS[job].graceH * HOUR <= now.getTime())
    .pop() || null;

/** The business's calendar day ("2026-12-08") of a moment, in Phoenix. */
export const phoenixDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
/** When a job's last scheduled start of a Phoenix day is (Phoenix has no daylight saving: UTC-7). */
const lastSlotOfDay = (job, day) =>
  slotsAround(job, new Date(`${day}T12:00:00-07:00`))
    .filter((s) => phoenixDay(s) === day)
    .pop();

/**
 * The lead search's days, newest first. It runs twice a day and daily_target is per DAY, so each day
 * adds up the leads to call of its runs: { day, leads, target, runs, complete, last }. A day is
 * complete once its last scheduled run (or a later one) is on record, or once it is over. Test runs
 * with a --limit (no target) and runs that failed or did not finish are not counted.
 */
export function leadDays(runs, now = new Date()) {
  const days = new Map();
  const today = phoenixDay(now);
  for (const r of runs) {
    if (!succeeded('daily-leads', r) || r.target == null || r.leads == null) continue;
    const started = new Date(r.started_at || r.finished_at);
    const key = phoenixDay(started);
    const d = days.get(key) || { day: key, leads: 0, target: 0, runs: 0, complete: key < today, last: null, each: [], dropped: {} };
    d.leads += r.leads;
    d.runs += 1;
    d.each.push({ at: started, leads: r.leads });
    // What removed companies this run: the filters before a company is looked up (counts.funnel,
    // minus the two that are not filters) and the checks after (counts.failed).
    for (const [why, k] of [...Object.entries(r.counts?.funnel || {}), ...Object.entries(r.counts?.failed || {})]) {
      if (why === 'companies to look up' || why === 'account already checked' || !Number(k)) continue;
      d.dropped[why] = (d.dropped[why] || 0) + Number(k);
    }
    d.target = Math.max(d.target, r.target);
    const lastSlot = lastSlotOfDay('daily-leads', key);
    if (lastSlot && started.getTime() >= lastSlot.getTime() - 15 * 60000) d.complete = true;
    if (!d.last || new Date(r.finished_at) > new Date(d.last.finished_at)) d.last = r;
    days.set(key, d);
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}

/** "Per run: 6:17 AM 0, 2:17 PM 3." Each run's leads to call, so a change can be judged run by run. */
export function perRunLine(d) {
  if (!d?.each?.length) return '';
  const time = (t) => t.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  return ` Per run: ${[...d.each]
    .sort((a, b) => a.at - b.at)
    .map((e) => `${time(e.at)} ${e.leads}`)
    .join(', ')}.`;
}

/** The filters that removed the most companies that day, biggest first, for the owner to decide on. */
export function biggestFilters(d, n = 3) {
  const top = Object.entries(d?.dropped || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
  return top.length ? ` Removed most: ${top.map(([why, k]) => `${why} (${k})`).join(', ')}.` : '';
}

/** "Today", "Yesterday" or "Dec 6", for a Phoenix day. */
export const dayName = (day, now = new Date()) => {
  if (day === phoenixDay(now)) return 'Today';
  if (day === phoenixDay(now.getTime() - 24 * HOUR)) return 'Yesterday';
  return new Date(`${day}T12:00:00-07:00`).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' });
};

/**
 * The state of one scheduled job from its recorded runs (newest first). A job that has not run
 * since its last due start is Down: "missed". A failed last run is Down. No record at all is Unknown.
 */
/**
 * A run that really worked. A daily lead run recorded as a success but with no lead count did not
 * finish (the lead finder crashed while its step still looked green, before runs.py treated a
 * missing summary as a failure), so it never counts as a success.
 */
export const succeeded = (job, r) => r.result === 'success' && !(job === 'daily-leads' && r.leads == null && !(r.counts && r.counts.limit != null));

export function jobState(job, runs, now = new Date()) {
  const last = runs[0];
  const lastOk = runs.find((r) => succeeded(job, r));
  const due = dueSlot(job, now);
  const base = { last_run: iso(last?.finished_at), last_success: iso(lastOk?.finished_at), next_expected_run: iso(nextRun(job, now)) };
  if (!last) return { ...base, status: 'unknown', detail: 'No run has been recorded yet. Runs are recorded from the first one after this version went live.' };
  const started = new Date(last.started_at || last.finished_at);
  if (due && started < new Date(due.getTime() - 15 * 60000)) {
    return {
      ...base,
      status: 'down',
      detail: `Missed: no run since ${phoenix(last.finished_at)}, and one was due at ${phoenix(due)}. Check GitHub > Actions: the workflow may be switched off or out of minutes.`,
    };
  }
  if (last.result !== 'success') {
    return {
      ...base,
      status: 'down',
      detail: `The last run (${phoenix(last.finished_at)}) ended in ${last.result}. Open it on GitHub to see the failed step${last.url ? `: ${last.url}` : ''}.`,
    };
  }
  if (!succeeded(job, last)) {
    return {
      ...base,
      status: 'down',
      detail: `The last run (${phoenix(last.finished_at)}) recorded no lead count, so the lead finder did not finish. Open it on GitHub to see the error${last.url ? `: ${last.url}` : ''}.`,
    };
  }
  return { ...base, status: 'ok', detail: last.detail || '' };
}

/**
 * The "New leads found each day" row: the lead search's own state (s, from jobState), its days
 * (leadDays) and the leads to call saved in the last 26 hours (n). The latest complete day is judged
 * against the daily target; today's runs so far are shown until today's last run is in.
 */
export function leadsState(s, days, n, now = new Date()) {
  const judged = days.find((d) => d.complete);
  const met = days.find((d) => d.complete && d.leads >= d.target);
  const today = days[0] && days[0].day === phoenixDay(now) && !days[0].complete ? days[0] : null;
  const plural = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  const soFar = today
    ? ` Today so far: ${plural(today.leads, 'lead')} to call from ${plural(today.runs, 'run')}${s.next_expected_run ? `; the next run starts ${phoenix(s.next_expected_run)}` : ''}.`
    : '';
  const last_success = iso(met?.last.finished_at);
  if (s.status !== 'ok') return { ...s, last_success, detail: `${s.detail} ${n} leads to call were saved in the last 26 hours.` };
  if (judged && judged.leads < judged.target) {
    const runs = judged.runs === 1 ? 'its one run' : `its ${judged.runs} runs added up`;
    return {
      ...s,
      status: 'warning',
      last_success,
      detail:
        `${dayName(judged.day, now)} the lead search saved ${judged.leads} leads to call (${runs}); the daily target is ${judged.target}.${perRunLine(judged)}${biggestFilters(judged)}${soFar} ${judged.last.detail || ''}`.trim(),
    };
  }
  const dayLine = judged ? `${dayName(judged.day, now)}: ${judged.leads} leads to call, daily target ${judged.target} met.${perRunLine(judged)}` : '';
  return { ...s, last_success: last_success || s.last_success, detail: `${dayLine}${soFar} ${n} leads to call saved in the last 26 hours.`.trim() };
}

/**
 * A failed network call in words the owner can act on, instead of ENOTFOUND or "fetch failed".
 * @param {any} e
 */
export function plainError(e) {
  const code = e?.cause?.code || e?.code || '';
  const name = e?.name || '';
  if (name === 'TimeoutError' || name === 'AbortError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT' || /no answer in/.test(e?.message || ''))
    return 'it did not answer in time';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'its address could not be found (a wrong address, or no internet connection here)';
  if (code === 'ECONNREFUSED') return 'nothing answered at that address (the service may be down)';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return 'the connection dropped part way';
  if (/certificate|CERT_|SSL/i.test(`${code} ${e?.message || ''}`)) return 'its security certificate was refused';
  if ((e?.message || '') === 'fetch failed') return 'the connection failed';
  return String(e?.message || e);
}

async function timed(fn) {
  try {
    return await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`no answer in ${LIMIT_MS / 1000} s`)), LIMIT_MS))]);
  } catch (e) {
    return { status: 'down', detail: `Could not check: ${plainError(e)}.` };
  }
}

const row = (key, tier, name, r, now) => ({
  // last_success is a real success: a recorded one, or, for a check made live just now and passed
  // (live: true: the database answering, a sign-in being set, the kill switch read), this moment.
  // null means it has never succeeded (shown as "never").
  key,
  tier,
  name,
  status: r.status,
  last_checked: now.toISOString(),
  last_success: r.last_success ?? (r.status === 'ok' && r.live ? now.toISOString() : null),
  last_run: r.last_run ?? null,
  next_expected_run: r.next_expected_run ?? null,
  detail: r.status === 'ok' ? r.detail || '' : r.detail || 'Not working.',
});

/** The rows both apps can work out from the shared database. `sql` is a postgres.js client or null. */
export async function databaseRows(sql, now = new Date()) {
  if (!sql) {
    const none = { status: 'down', detail: 'This app has no DATABASE_URL, so nothing can be checked.' };
    return DB_ROWS.map(([key, tier, name]) => row(key, tier, name, none, now));
  }
  const t0 = Date.now();
  const db = await timed(async () => {
    // Connections in use against the database's limit (Aiven free: 20, a few kept for its own admin).
    // When they ran out on 2026-12-19 almost every button failed, so the status page shows the count.
    const [c] = await sql`select count(*)::int as used, current_setting('max_connections')::int as max from pg_stat_activity where backend_type = 'client backend'`;
    const busy = c && c.max > 0 && c.used >= c.max * 0.75;
    const conns = c ? ` Database connections in use: ${c.used} of ${c.max}.` : '';
    return {
      status: busy ? 'warning' : 'ok',
      live: true,
      detail: `Answered in ${Date.now() - t0} ms.${conns}${busy ? ' That is close to the limit: buttons fail when it is reached.' : ''}`,
    };
  });
  if (db.status !== 'ok') {
    const down = { status: 'down', detail: `The database did not answer (${db.detail}). Everything below depends on it.` };
    return DB_ROWS.map(([key, tier, name]) => row(key, tier, name, key === 'database' ? db : down, now));
  }
  const runs = await sql`select job, started_at, finished_at, result, leads, target, counts, detail, url from job_runs
                         where finished_at > now() - interval '8 days' order by finished_at desc limit 400`.catch(logged('status page: recent job runs', []));
  const of = (job) => runs.filter((r) => r.job === job);
  // null when the settings could not be read: the switches row is then Down, never a guessed OK.
  const settingRows = await sql`select key, value from bot_settings where key in ('mode', 'flyer_email_hold', 'backup_restore_tested', 'pause_all')`.catch(
    logged('status page: settings', null),
  );
  const settings = Object.fromEntries((settingRows || []).map((r) => [r.key, r.value]));
  const out = {};

  out.database = db;

  // Important: leads found each day. The search runs twice a day; the target is for the whole day.
  out.leads = await timed(async () => {
    const daily = of('daily-leads');
    const s = jobState('daily-leads', daily, now);
    const [{ n } = { n: 0 }] = await sql`select count(*)::int as n from leads where found_at > now() - interval '26 hours' and kind = 'call'`;
    return leadsState(s, leadDays(daily, now), n, now);
  });

  // Important: bot replies written and sent.
  out.bot = await timed(async () => {
    const mode = ['off', 'drafts', 'on'].includes(settings.mode) ? settings.mode : 'off';
    const bot = jobState('text-bot', of('text-bot'), now);
    const [q] = await sql`select count(*) filter (where status = 'queued' and created_at < now() - interval '30 minutes')::int as stuck,
                                 count(*) filter (where status = 'draft' and created_at < now() - interval '2 hours')::int as waiting
                          from bot_drafts`;
    const [w] = await sql`select count(distinct t.lead_id)::int as n from texts t
                          where t.direction = 'in' and t.created_at < now() - interval '2 hours' and t.created_at > now() - interval '3 days'
                            and not exists (select 1 from texts o where o.lead_id = t.lead_id and o.direction = 'out' and o.created_at > t.created_at)`;
    const [sent] = await sql`select max(created_at) as at from texts where direction = 'out' and sent_by like 'Bot%'`;
    const base = { last_success: iso(sent?.at), last_run: bot.last_run, next_expected_run: bot.next_expected_run };
    if (q.stuck)
      return {
        ...base,
        status: 'down',
        detail: `${q.stuck} bot text${q.stuck === 1 ? ' was' : 's were'} written but not sent for over 30 minutes. Check the Twilio row and the Bot page.`,
      };
    if (mode !== 'off' && bot.status === 'down')
      return { ...base, status: 'down', detail: `The bot is ${mode === 'on' ? 'On' : 'on Drafts only'}, but its runs are not working: ${bot.detail}` };
    if (mode === 'drafts' && q.waiting)
      return { ...base, status: 'warning', detail: `${q.waiting} draft${q.waiting === 1 ? ' has' : 's have'} waited over 2 hours for you to send or skip on the Bot page.` };
    if (w.n)
      return {
        ...base,
        status: 'warning',
        detail: `${w.n} conversation${w.n === 1 ? ' has' : 's have'} a reply from a lead with no answer for over 2 hours${mode === 'off' ? ' (the bot is switched Off, so a person answers)' : ''}.`,
      };
    return {
      ...base,
      status: 'ok',
      detail:
        mode === 'off'
          ? 'The bot is switched Off on purpose; people answer the texts. Nothing is waiting.'
          : `The bot is ${mode === 'on' ? 'On' : 'on Drafts only'} and nothing is waiting.`,
    };
  });

  // Important: flyers made for paid orders.
  out.flyers_made = await timed(async () => {
    const [o] =
      await sql`select count(*) filter (where status = 'paid' and flyer_status is null and coalesce((data->>'paidAt')::timestamptz, created_at) < now() - interval '1 hour')::int as stuck,
                                 count(*) filter (where flyer_status = 'failed')::int as failed,
                                 count(*) filter (where flyer_status = 'needs_photo')::int as photo,
                                 max(flyer_made_at) filter (where flyer_status = 'done') as last
                          from orders`;
    const orders = of('orders');
    const base = { last_success: iso(o.last), last_run: iso(orders[0]?.finished_at) };
    if (o.stuck)
      return {
        ...base,
        status: 'down',
        detail: `${o.stuck} paid order${o.stuck === 1 ? ' has' : 's have'} had no flyer for over an hour. Check the flyer runs on GitHub, then use "Make the flyer again" on the orders page.`,
      };
    if (orders[0] && orders[0].result !== 'success')
      return { ...base, status: 'down', detail: `The last flyer run (${phoenix(orders[0].finished_at)}) ended in ${orders[0].result}.` };
    if (o.failed || o.photo)
      return {
        ...base,
        status: 'warning',
        detail:
          [o.failed && `${o.failed} flyer${o.failed === 1 ? '' : 's'} failed`, o.photo && `${o.photo} need${o.photo === 1 ? 's' : ''} a photo`].filter(Boolean).join(', ') +
          '. See the orders page.',
      };
    return { ...base, status: 'ok', detail: 'Every paid order has its flyer or is within its first hour.' };
  });

  // Important: finished flyers emailed to customers.
  out.flyers_emailed = await timed(async () => {
    const hold = settings.flyer_email_hold === 'on';
    const [o] =
      await sql`select count(*) filter (where status = 'paid' and flyer_status = 'done' and sent_at is null and flyer_made_at < now() - interval '30 minutes')::int as late,
                                 max(sent_at) as last from orders`;
    const base = { last_success: iso(o.last) };
    if (hold)
      return {
        ...base,
        status: 'warning',
        detail: `Flyer emails are on hold (Settings), so finished flyers wait for you${o.late ? `: ${o.late} waiting` : ''}. Send them from the orders page, or turn the hold off.`,
      };
    if (o.late)
      return {
        ...base,
        status: 'down',
        detail: `${o.late} finished flyer${o.late === 1 ? ' has' : 's have'} not been emailed after 30 minutes. Check the Email (Resend) row, then send from the orders page.`,
      };
    return { ...base, status: 'ok', detail: 'Every finished flyer on a paid order has been emailed.' };
  });

  for (const [job, key] of [
    ['daily-leads', 'job_daily'],
    ['text-bot', 'job_textbot'],
    ['bot-daily', 'job_report'],
  ])
    out[key] = jobState(job, of(job), now);

  // Key: screenshots the owner texts in, turned into leads by the Ad screenshots runs.
  out.job_shots = await timed(async () => {
    const s = jobState('ad-shots', of('ad-shots'), now);
    const [w] = await sql`select count(*)::int as waiting,
                                 count(*) filter (where created_at < now() - make_interval(hours => ${SHOTS_LATE_H}))::int as late,
                                 min(created_at) as oldest
                          from ad_shots where status = 'new'`;
    return shotsState(s, { waiting: w.waiting, late: shotHours(now) ? w.late : 0, oldest: w.oldest }, now);
  });

  out.job_orders = await timed(async () => {
    const orders = of('orders');
    if (!orders.length) return { status: 'unknown', detail: 'No flyer run recorded in the last 8 days (one starts when an order is paid).' };
    const ok = orders.find((r) => r.result === 'success');
    const base = { last_run: iso(orders[0].finished_at), last_success: iso(ok?.finished_at) };
    return orders[0].result === 'success'
      ? { ...base, status: 'ok', detail: `Last run ${ago(orders[0].finished_at, now)} succeeded.` }
      : { ...base, status: 'down', detail: `The last flyer run (${phoenix(orders[0].finished_at)}) ended in ${orders[0].result}.${orders[0].url ? ` ${orders[0].url}` : ''}` };
  });

  // Key: the AI quality check (golden set), run every Monday and on bot or model changes; only runs
  // on main are recorded (golden.yml), so a red check on a pull request does not show here.
  out.golden = await timed(async () => {
    const g = of('golden');
    if (!g.length) return { status: 'unknown', detail: 'No golden set run on main recorded in the last 8 days. It runs every Monday (GitHub > Actions > Golden set).' };
    const ok = g.find((r) => r.result === 'success');
    const base = { last_run: iso(g[0].finished_at), last_success: iso(ok?.finished_at) };
    return g[0].result === 'success'
      ? { ...base, status: 'ok', detail: `Every sample text and flyer passed ${ago(g[0].finished_at, now)}.` }
      : {
          ...base,
          status: 'down',
          detail: `The last golden set run (${phoenix(g[0].finished_at)}) failed: the pinned model wrote a text or flyer that is off. Open it to see which case${g[0].url ? `: ${g[0].url}` : ''}.`,
        };
  });

  // Key: the Claude Code sign-in the flyers and the bot use (recorded by each run).
  out.claude = await timed(async () => {
    const withToken = runs.filter((r) => r.counts?.claude);
    const last = withToken[0];
    if (!last) return { status: 'unknown', detail: 'No run has recorded the Claude sign-in yet.' };
    const okRun = withToken.find((r) => r.counts.claude === 'set' && r.result === 'success');
    const base = { last_run: iso(last.finished_at), last_success: iso(okRun?.finished_at) };
    if (last.counts.claude === 'missing')
      return {
        ...base,
        status: 'down',
        detail: 'The CLAUDE_CODE_OAUTH_TOKEN secret is missing in GitHub, so no flyers or bot texts are written. Make one with `claude setup-token` and save it as that secret.',
      };
    if (last.result !== 'success')
      return {
        ...base,
        status: 'warning',
        detail: `The last run that uses Claude (${last.job}, ${phoenix(last.finished_at)}) failed. If its log says the token was refused, make a new one with \`claude setup-token\`.`,
      };
    return { ...base, status: 'ok', detail: `Used by the ${last.job} run ${ago(last.finished_at, now)}.` };
  });

  // Basic: backup. Neon keeps a point-in-time restore window; a nightly pg_dump (db-backup.yml)
  // keeps copies for 30+ days; the owner records each restore test. OK only with all of them.
  out.backup = await timed(async () => {
    // The latest restore test: the nightly one (each backup run restores its copy into a scratch
    // database and compares row counts) or one recorded by hand in Settings, whichever is newer.
    const nightly = of('db-backup').find((r) => r.result === 'success' && r.counts?.restore_ok);
    const tested = [settings.backup_restore_tested, iso(nightly?.finished_at)]
      .filter(Boolean)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())
      .pop();
    const days = tested ? (now.getTime() - new Date(tested).getTime()) / (24 * HOUR) : Infinity;
    const copy = jobState('db-backup', of('db-backup'), now);
    const copyLine = copy.last_success ? `Latest database copy ${phoenix(copy.last_success)}.` : 'No nightly database copy is recorded yet.';
    const testLine = tested
      ? `Last restore test ${phoenix(tested)}${nightly && iso(nightly.finished_at) === tested ? ` (all ${nightly.counts.rows} rows restored into a scratch database)` : ''}.`
      : 'No restore test is recorded yet: the nightly backup run does one from tonight, or record one done by hand in Settings.';
    const base = { last_success: copy.last_success, last_run: copy.last_run, next_expected_run: copy.next_expected_run };
    const detail = `${copyLine} ${testLine}`;
    if (copy.status === 'down') return { ...base, status: 'warning', detail: `${copy.detail} ${testLine}` };
    if (!copy.last_success || !tested) return { ...base, status: 'warning', detail };
    if (days > 95) return { ...base, status: 'warning', detail: `${copyLine} The last restore test was ${Math.round(days)} days ago; do one every 3 months.` };
    return { ...base, status: 'ok', detail };
  });

  out.switches = switchesState(settingRows);

  // Key: the follow-up nudges (the drip), written by the hourly text bot run for texts and emails.
  out.drip = await timed(async () => {
    const [d] = await sql`select
        (select count(*) from bot_drafts where kind like 'followup%' and created_at > now() - interval '7 days')::int as texts,
        (select count(*) from emails where direction = 'out' and kind like 'nudge%' and created_at > now() - interval '7 days')::int as emails,
        greatest((select max(sent_at) from bot_drafts where kind like 'followup%' and status = 'sent'),
                 (select max(created_at) from emails where direction = 'out' and kind like 'nudge%' and status = 'sent')) as last`;
    return dripState(jobState('text-bot', of('text-bot'), now), settings, d);
  });

  // Key: Twilio's delivery reports on the texts we send (/api/twilio/status). Reads counts only.
  out.text_delivery = await timed(async () => {
    const [d] = await sql`select count(*)::int as sent,
        count(*) filter (where status in ('delivered', 'read', 'undelivered', 'failed', 'canceled'))::int as reported,
        count(*) filter (where status in ('undelivered', 'failed', 'canceled'))::int as failed,
        (select max(created_at) from texts where direction = 'out' and status in ('delivered', 'read')) as last
      from texts where direction = 'out' and sid is not null
        and created_at > now() - interval '3 days' and created_at < now() - interval '1 hour'`;
    return deliveryState(d);
  });

  return DB_ROWS.map(([key, tier, name]) => row(key, tier, name, out[key] || { status: 'unknown', detail: 'Not checked.' }, now));
}

/**
 * The kill switch and the other owner switches, from the bot_settings rows (null when they could not
 * be read). Paused everything is a Warning: on purpose, but nothing goes out while it is on.
 */
/** @param {{ key: string, value: string }[] | null} rows */
export function switchesState(rows) {
  if (!rows) return { status: 'down', detail: 'The settings could not be read from the database, so the switches are not known. Check the Database row.' };
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const rest = `Texting bot: ${{ off: 'Off', drafts: 'Drafts only', on: 'On' }[s.mode] || 'Off'}. Flyer emails to customers: ${s.flyer_email_hold === 'on' ? 'ON HOLD (wait for you)' : 'sent as soon as a flyer is made'}.`;
  if (s.pause_all === 'on')
    return {
      status: 'warning',
      detail: `Pause everything (the kill switch) is ON: no texts, emails, flyers or lead searches run. Turn it off in Settings when you are ready. ${rest}`,
    };
  return { status: 'ok', live: true, detail: `Pause everything (the kill switch) is off. ${rest}` };
}

/**
 * The follow-up nudges row: the text bot run's state (s, from jobState), the settings and
 * d = { texts, emails, last }: nudges written in the last 7 days and when the last one went out.
 */
/** @param {any} s @param {Record<string, string>} settings @param {any} d */
export function dripState(s, settings, d) {
  const base = { last_success: iso(d?.last), last_run: s.last_run, next_expected_run: s.next_expected_run };
  const written = `${d?.texts || 0} text nudge${d?.texts === 1 ? '' : 's'} and ${d?.emails || 0} email nudge${d?.emails === 1 ? '' : 's'} written in the last 7 days.`;
  if (settings.pause_all === 'on') return { ...base, status: 'warning', detail: `Everything is paused (Settings), so no nudges go out. ${written}` };
  const mode = ['off', 'drafts', 'on'].includes(settings.mode) ? settings.mode : 'off';
  if (mode === 'off') return { ...base, status: 'ok', detail: `The bot is switched Off on purpose, so no nudges are written. ${written}` };
  if (s.status === 'down' || s.status === 'unknown') return { ...base, status: s.status, detail: `Nudges are written by the hourly texting bot run: ${s.detail} ${written}` };
  return { ...base, status: 'ok', detail: written };
}

/** The text delivery reports row, from d = { sent, reported, failed, last } over the last 3 days. */
/** @param {any} d */
export function deliveryState(d) {
  const base = { last_success: iso(d?.last) };
  const sent = d?.sent || 0;
  if (!sent) return { ...base, status: 'unknown', detail: 'No texts were sent in the last 3 days, so there is no delivery report to check.' };
  if (!d.reported && sent >= 3)
    return {
      ...base,
      status: 'warning',
      detail: `None of the ${sent} texts sent in the last 3 days got a delivery report from Twilio, so texts that never arrive are not caught. Check TEXT_STATUS_URL in Vercel (it must end in /api/twilio/status).`,
    };
  if (sent >= 5 && d.failed / sent > 0.3)
    return {
      ...base,
      status: 'warning',
      detail: `${d.failed} of ${sent} texts sent in the last 3 days did not arrive (landlines, dead numbers or carrier filtering). See the Texts page for the reasons.`,
    };
  return { ...base, status: 'ok', detail: `${d.reported} of ${sent} texts sent in the last 3 days have Twilio's report; ${d.failed} did not arrive.` };
}

/**
 * The calling app's "Emails to leads go out" row. env = { ready, postal, paused } and
 * d = { stuck, last_sent, last_failed, failed_why, bounced } from the emails table.
 */
/** @param {{ ready: boolean, postal: boolean, paused: boolean }} env @param {any} d */
export function leadEmailsState(env, d) {
  const base = { last_success: iso(d?.last_sent) };
  if (!env.ready) return { ...base, status: 'down', detail: 'RESEND_API_KEY or EMAIL_FROM is missing on the calling app, so no email can go to a lead.' };
  if (!env.postal)
    return { ...base, status: 'down', detail: 'EMAIL_POSTAL_ADDRESS is missing on the calling app; every email to a lead is refused until it is set (the law requires it).' };
  if (env.paused) return { ...base, status: 'warning', detail: 'Everything is paused (Settings), so no email goes to a lead.' };
  if (d.stuck)
    return {
      ...base,
      status: 'down',
      detail: `${d.stuck} bot email${d.stuck === 1 ? ' has' : 's have'} waited over 30 minutes to be sent. Check the Emails page and the Bot page.`,
    };
  if (d.last_failed && (!d.last_sent || new Date(d.last_failed) > new Date(d.last_sent)))
    return {
      ...base,
      status: 'down',
      detail: `The last email to a lead failed (${d.failed_why || 'Resend refused it'}) and none has gone out since. Check the Resend key and domain.`,
    };
  const bounced = d.bounced ? ` ${d.bounced} bounced in the last 7 days.` : '';
  return { ...base, status: 'ok', detail: d.last_sent ? `Email is set up and the last email went out.${bounced}` : 'Email is set up. No email has been sent to a lead yet.' };
}

/**
 * The Resend webhook row (replies, delivered and bounced reports). env = { secret } and
 * d = { sent, reported, last_in } over the last 7 days.
 */
/** @param {{ secret: boolean }} env @param {any} d */
export function emailWebhookState(env, d) {
  const base = { last_success: iso(d?.last_in) };
  if (!env.secret) return { ...base, status: 'down', detail: 'RESEND_WEBHOOK_SECRET is missing on the calling app, so every reply and bounce report Resend sends is refused.' };
  if (d.sent >= 3 && !d.reported)
    return {
      ...base,
      status: 'warning',
      detail: `Resend has reported on none of the ${d.sent} emails sent in the last 7 days. Check that Resend's webhook points to /api/email/inbound with email.received, email.delivered and email.bounced.`,
    };
  if (!d.sent && !d.last_in)
    return { ...base, status: 'unknown', detail: 'The webhook secret is set, but no email was sent or received in the last 7 days, so it could not be confirmed.' };
  return { ...base, status: 'ok', detail: `${d.reported} of ${d.sent} emails sent in the last 7 days have Resend's report.` };
}

// [key, tier, name], in the order they are shown.
export const DB_ROWS = [
  ['leads', 'important', 'New leads found each day'],
  ['bot', 'important', 'Bot replies written and sent'],
  ['flyers_made', 'important', 'Flyers made for paid orders'],
  ['flyers_emailed', 'important', 'Finished flyers emailed to customers'],
  ['job_daily', 'key', JOBS['daily-leads'].name],
  ['job_textbot', 'key', JOBS['text-bot'].name],
  ['job_report', 'key', JOBS['bot-daily'].name],
  ['job_shots', 'key', JOBS['ad-shots'].name],
  ['job_orders', 'key', 'Flyer runs on GitHub'],
  ['golden', 'key', 'AI quality check (golden set)'],
  ['claude', 'key', 'Claude Code sign-in (flyers and bot texts)'],
  ['drip', 'key', 'Follow-up nudges (texts and emails at 23 hours and 3 days)'],
  ['text_delivery', 'key', 'Text delivery reports (Twilio)'],
  ['database', 'basic', 'Database (Neon)'],
  ['backup', 'basic', 'Database backup and restore'],
  ['switches', 'basic', 'Pause everything (kill switch), bot switch and flyer-email hold'],
];
// The rows each app checks itself, so the other can show them (or Unknown when it can't ask).
export const APP_ROWS = {
  web: [
    ['calls', 'important', 'Calls can be logged (calling app)'],
    ['texting', 'important', 'Texts to leads go out'],
    ['emails', 'important', 'Emails to leads go out'],
    ['email_webhook', 'key', 'Email replies and bounce reports (Resend webhook)'],
    ['alerts_app', 'key', 'Owner alert emails (calling app)'],
    ['twilio', 'basic', 'Text messages (Twilio)'],
    ['signin_app', 'basic', 'Calling app sign-in'],
    ['version_app', 'basic', 'Calling app version'],
  ],
  site: [
    ['orders', 'important', 'Orders taken and paid (Stripe)'],
    ['webhook', 'key', 'Stripe payment confirmations (webhook)'],
    ['github', 'key', 'Paid orders start a flyer run'],
    ['resend', 'basic', 'Email to customers (Resend)'],
    ['signin_site', 'basic', 'Order site sign-in'],
    ['version_site', 'basic', 'Order site version'],
  ],
};

/** Runs this app's own checks: `checks` maps a row key to an async function returning { status, detail, ... }. */
export async function appRows(app, checks, now = new Date()) {
  return Promise.all(
    APP_ROWS[app].map(async ([key, tier, name]) => row(key, tier, name, checks[key] ? await timed(checks[key]) : { status: 'unknown', detail: 'Not checked.' }, now)),
  );
}

/** ADMIN_STATUS_TOKEN must be at least this long; a shorter one is refused by both apps. */
export const MIN_TOKEN_LENGTH = 16;

/** What is wrong with ADMIN_STATUS_TOKEN, in plain words, or '' when it is fine (or not set). */
export function tokenProblem(token = process.env.ADMIN_STATUS_TOKEN) {
  if (!token || token.length >= MIN_TOKEN_LENGTH) return '';
  return `ADMIN_STATUS_TOKEN is set but is only ${token.length} characters long. It must be at least ${MIN_TOKEN_LENGTH}: make a longer one and set the same value in both Vercel projects.`;
}

/** The other app's own rows, read from its /admin/status.json. Unknown rows when it can't be read. */
/**
 * The other app's address: its setting when set, the live address only on Vercel production, and ''
 * anywhere else, so a local or test copy never asks the live apps for their status.
 */
export const otherAppUrl = (setting, live, env = process.env) => (setting || (env.VERCEL_ENV === 'production' ? live : '')).replace(/\/$/, '');

export async function remoteRows(app, baseUrl, now = new Date()) {
  const token = process.env.ADMIN_STATUS_TOKEN;
  const unknown = (why) => APP_ROWS[app].map(([key, tier, name]) => row(key, tier, name, { status: 'unknown', detail: why }, now));
  const label = app === 'web' ? 'the calling app' : 'the order site';
  if (!baseUrl)
    return unknown(
      `${label}'s address is not set (${app === 'web' ? 'CALLING_APP_URL' : 'SITE_URL'}), so it was not asked. Outside production this is on purpose: a test copy never asks the live apps.`,
    );
  if (!token) return unknown(`Can't ask ${label}: set the same ADMIN_STATUS_TOKEN in both Vercel projects.`);
  if (tokenProblem(token)) return unknown(`Can't ask ${label}: ${tokenProblem(token)}`);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/admin/status.json?scope=local`, {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    if (res.status === 401 || res.status === 403)
      return unknown(`${label} refused the status check: ADMIN_STATUS_TOKEN must be the same in both Vercel projects. Copy it from one to the other and redeploy.`);
    if (!res.ok) return unknown(`${label} could not give its status right now (error ${res.status}). Open ${baseUrl.replace(/\/$/, '')}/admin to see it there.`);
    const json = await res.json();
    const got = Object.fromEntries((json.functions || []).map((f) => [f.key, f]));
    return APP_ROWS[app].map(([key, tier, name]) =>
      got[key] ? { ...got[key], tier, name } : row(key, tier, name, { status: 'unknown', detail: `${label} did not report this.` }, now),
    );
  } catch (e) {
    return unknown(`Could not reach ${label}: ${plainError(e)}.`);
  }
}

/** The whole page: rows in group order, the overall status (the worst Important one) and the time. */
// What each Important function needs in order to work. When one of these rows is Down, the function
// cannot work either, so it is Down too, with the reason, before any customer has to wait.
export const NEEDS = {
  flyers_made: ['github', 'claude', 'job_orders'],
  flyers_emailed: ['resend'],
  texting: ['twilio'],
  text_delivery: ['twilio'],
};

/** Marks each row whose prerequisite is Down as Down itself, naming the prerequisite and what to fix. */
export function withNeeds(rows) {
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  return rows.map((r) => {
    if (r.status === 'down') return r;
    const broken = (NEEDS[r.key] || []).map((k) => by[k]).filter((d) => d && d.status === 'down');
    if (!broken.length) return r;
    return {
      ...r,
      status: 'down',
      detail: `Can't work right now: ${broken.map((d) => `"${d.name}" is down (${d.detail.replace(/\.$/, '')})`).join('; ')}. Fix that first. ${r.detail}`.trim(),
    };
  });
}

export function assemble(product, rows, now = new Date()) {
  const order = Object.keys(TIERS);
  const functions = withNeeds(rows).sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
  const important = functions.filter((f) => f.tier === 'important');
  const overall = important.reduce((w, f) => (RANK[f.status] > RANK[w] ? f.status : w), 'ok');
  return { product, checked_at: now.toISOString(), overall, functions };
}

/** Checks a status.json request: the admin cookie (checked by the caller) or the read-only token. */
export function bearerOk(req) {
  const token = process.env.ADMIN_STATUS_TOKEN;
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || tokenProblem(token) || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i += 1) diff |= got.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}
