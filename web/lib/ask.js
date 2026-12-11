import { randomBytes } from 'node:crypto';
import { sql, TZ, today } from './db';
import { ensureSchema } from './schema';
import { funnelFor, stopOf, stopsFor, STEPS, STOPS, WINDOWS } from './results';
import { callStats } from './callStats';
import { startWorkflow, kickOn } from './dispatch';
import { paused } from './settings';

// "Ask AI" on Results. The question and everything Claude may read (the page's numbers for each
// period, where leads stop, calling numbers, the bot's daily reports and the latest conversations)
// are saved in ask_questions; the "Ask AI" GitHub run (leadfinder/ask.py) answers with Claude Code
// on the setup token and saves the answer, which the page then picks up. Claude gets no tools: it
// can read what is in the pack and nothing else, and can't send, tag or change anything.

export const MAX_QUESTION = 1500;
export const MAX_TURNS = 16;
export const PER_HOUR = 30;
const CONVERSATIONS = 30;
const MESSAGES_EACH = 24;

/**
 * The chat as the page sent it, cleaned: user and assistant turns only, trimmed, the question last.
 * @param {unknown} raw
 * @returns {{ role: 'user' | 'assistant', content: string }[] | null}
 */
export function cleanTurns(raw) {
  if (!Array.isArray(raw)) return null;
  const turns = raw
    .slice(-MAX_TURNS)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: m.role,
      content: String(m.content)
        .trim()
        .slice(0, m.role === 'user' ? MAX_QUESTION : 6000),
    }));
  while (turns.length && turns[0].role !== 'user') turns.shift();
  return turns.length && turns[turns.length - 1].role === 'user' ? turns : null;
}

const short = (/** @type {any} */ s, n = 300) => (s == null ? null : String(s).replace(/\s+/g, ' ').trim().slice(0, n));

/** Everything Claude may read for one question. Numbers come from the same code as the Results page. */
export async function buildPack() {
  await ensureSchema();
  /** @type {Record<string, any>} */
  const periods = {};
  for (const [days, name] of WINDOWS) {
    const [f, s] = await Promise.all([funnelFor(Number(days)), stopsFor(Number(days))]);
    periods[name] = {
      funnel: Object.fromEntries(STEPS.map(([k, label]) => [label, f[k]])),
      otherOrders: f.other,
      otherOrdersPaid: f.otherPaid,
      moneyTakenIn: f.revenue,
      whereLeadsStop: Object.fromEntries(STOPS.map(([k, label]) => [label, s[k]])),
      leadsFound: s.total,
    };
  }
  /** @type {Record<string, any>} */
  const calls = {};
  for (const days of [7, 30]) {
    const c = await callStats(days).catch(() => null);
    if (c) calls[`last ${days} days`] = { calls: c.called, outcomes: c.pie, answered: c.answer, closedWarmLeads: c.close, people: c.people };
  }
  const statuses = await sql`select status, count(*)::int as n from leads group by 1 order by 2 desc`;
  const trades = await sql`select coalesce(nullif(trade, ''), 'unknown') as trade, count(*)::int as n from leads group by 1 order by 2 desc limit 25`;
  const cities = await sql`select coalesce(nullif(city, ''), 'unknown') as city, count(*)::int as n from leads group by 1 order by 2 desc limit 25`;
  const reports = await sql`select day, data from bot_reports order by day desc limit 14`.catch(() => []);
  // The latest conversations: leads with a text in the last 60 days, newest first. No phone numbers.
  const leads = await sql`
    select l.id, l.business, l.city, l.trade, l.status, l.source, l.found_at,
           (select array_agg(tag order by tag) from lead_tags g where g.lead_id = l.id) as tags,
           max(t.created_at) as last_text
    from leads l join texts t on t.lead_id = l.id
    where t.created_at > now() - interval '60 days'
    group by l.id order by last_text desc limit ${CONVERSATIONS}`;
  const ids = leads.map((/** @type {any} */ l) => Number(l.id));
  const stops = await stopOf(ids);
  const texts = ids.length
    ? await sql`select lead_id, direction, sent_by, body, created_at from (
        select t.*, row_number() over (partition by lead_id order by created_at desc) as r from texts t where t.lead_id in ${sql(ids)}) x
        where r <= ${MESSAGES_EACH} order by lead_id, created_at`
    : [];
  const stopName = Object.fromEntries(STOPS.map(([k, label]) => [k, label]));
  const conversations = leads.map((/** @type {any} */ l) => ({
    lead: Number(l.id),
    business: l.business,
    city: l.city,
    trade: l.trade,
    status: l.status,
    source: l.source,
    found: l.found_at,
    pipelineStep: stopName[stops[String(l.id)]] || null,
    tags: l.tags || [],
    messages: texts
      .filter((/** @type {any} */ t) => String(t.lead_id) === String(l.id))
      .map((/** @type {any} */ t) => ({
        at: t.created_at,
        from: t.direction === 'in' ? 'lead' : t.sent_by && String(t.sent_by).startsWith('Bot') ? 'bot' : 'us',
        text: short(t.body, 500),
      })),
  }));
  const [{ n: textedLeads }] = await sql`select count(distinct lead_id)::int as n from texts where lead_id is not null and created_at > now() - interval '60 days'`;
  return {
    today: today(),
    timeZone: TZ,
    periods,
    whereLeadsStopMeans: Object.fromEntries(STOPS.map(([, label, means]) => [label, means])),
    calls,
    leadsByStatus: statuses,
    leadsByTrade: trades,
    leadsByCity: cities,
    botDailyReports: reports,
    conversations,
    conversationsNote: `The ${conversations.length} most recent of ${textedLeads} leads texted in the last 60 days, up to ${MESSAGES_EACH} newest messages each.`,
  };
}

/**
 * Saves the question and starts the run that answers it. Returns { ref } or { error, status }.
 * @param {{ role: 'user' | 'assistant', content: string }[]} turns
 * @param {string} by
 */
export async function ask(turns, by) {
  if (!kickOn()) return { error: 'Ask AI is not set up: the app cannot start GitHub runs (GITHUB_REPO and GITHUB_DISPATCH_TOKEN in Vercel).', status: 503 };
  await ensureSchema();
  // The master switch covers this paid AI call too (security check round 4, issue 11).
  if (await paused()) return { error: 'Everything is paused (Settings > Pause everything), so Ask AI is off too. Turn the pause off to ask.', status: 409 };
  await sql`delete from ask_questions where created_at < now() - interval '30 days'`;
  const [{ n }] = await sql`select count(*)::int as n from ask_questions where created_at > now() - interval '1 hour'`;
  if (n >= PER_HOUR) return { error: "That's a lot of questions this hour. Try again a little later.", status: 429 };
  const pack = await buildPack();
  const ref = randomBytes(18).toString('base64url');
  await sql`insert into ask_questions (ref, asked_by, messages, pack) values (${ref}, ${by}, ${sql.json(turns)}, ${sql.json(JSON.parse(JSON.stringify(pack)))})`;
  if (!(await startWorkflow('ask.yml', { ref }, 'Ask AI run'))) {
    await sql`update ask_questions set status = 'failed', answer = 'GitHub would not start the run. Try again in a minute.', pack = null where ref = ${ref}`;
    return { error: 'GitHub would not start the run. Try again in a minute.', status: 502 };
  }
  return { ref };
}

/** Where one question is: { status, answer }. A question with no answer after 6 minutes has failed. @param {string} ref */
export async function answerFor(ref) {
  const [row] = await sql`select status, answer, created_at from ask_questions where ref = ${String(ref).slice(0, 64)}`;
  if (!row) return { status: 'missing', answer: null };
  if ((row.status === 'queued' || row.status === 'working') && Date.now() - new Date(row.created_at).getTime() > 6 * 60_000) {
    return { status: 'failed', answer: 'No answer came back in 6 minutes. The Ask AI run may have failed (Actions tab on GitHub).' };
  }
  return { status: row.status, answer: row.answer };
}
