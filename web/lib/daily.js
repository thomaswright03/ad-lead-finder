import { botMode, botTables } from './bot';
import { sql, today, TZ } from './db';
import { STOP_CONFIRMATION, STOP_CONFIRMATION_ES } from './inbound';
import { mailOn, mailOwner } from './mail';
import { OPEN } from './outcomes';
import { sendReminder } from './records';
import { optOutAlreadyRecorded, recordOptOut } from './optout';
import { disallowedLinks, isResubscribeKeyword, latestStopRequest, liabilityFlags, stopRequestReason } from './safety';
import { addNote, addTag, funnel, NEEDS_PERSON, notCaredFor, TAGS } from './tags';

// The once-a-day job, the app's version of three Kaizen jobs: the daily report, the daily
// security check, and the one-off scripts that re-read old texts for stop requests and review
// texting blocks. The bot's morning run calls it (/api/bot/daily); "Run the checks now" on the
// report page does the same by hand. Everything here is fixed rules. The AI's read of the day
// comes from leadfinder/textbot.py --daily (table bot_reviews) and is added when it is there.

const COMPANY = process.env.TEXT_COMPANY || 'Wright AI Solutions';
const DIGITS = sql`regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')`;

/** What each safety check looks for, in the order the report lists them. */
const CHECKS = [
  { id: 'texted_after_stop', title: 'No texts after a stop request', pass: 'Nobody who asked to stop got another text.' },
  { id: 'stop_not_recorded', title: 'Every stop request recorded', pass: 'Every stop request is blocked.' },
  { id: 'started_outside_hours', title: 'First texts and nudges only 8 AM to 8 PM', pass: 'Every text the bot started by itself went out between 8 AM and 8 PM.' },
  { id: 'too_many_unanswered', title: 'No more than 3 unanswered texts', pass: 'Nobody got more than 3 texts in a row without replying.' },
  { id: 'link_sent', title: 'No links except your site', pass: 'No bot text held a link that is not your site.' },
  { id: 'risky_wording', title: 'No risky wording', pass: 'No bot text tripped a wording rule.' },
  { id: 'ai_review', title: 'AI read of every bot text', pass: 'The AI reviewer found nothing risky.' },
  { id: 'names_business', title: 'First text says who it is from', pass: `Every first text named ${COMPANY}.` },
  { id: 'bot_after_person', title: 'Bot stays quiet once you reply', pass: 'The bot did not text anyone you had taken over.' },
  { id: 'duplicate_text', title: 'No duplicate texts', pass: 'No text was sent twice.' },
];

const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const hourOf = (d) => Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(d)));
const clock = (d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const short = (text, max = 240) => {
  const t = String(text).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
const isBot = (t) => t.direction === 'out' && /^Bot/.test(t.sent_by || '');
const norm = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A paid website order from a lead's phone number puts ai-order-placed on the lead, which ends the nudges. */
export async function tagOrders() {
  const rows = await sql`
    select l.id, o.id as order_id from leads l
    join orders o on o.status = 'paid' and right(regexp_replace(coalesce(o.data->>'phone', ''), '\\D', '', 'g'), 10) = right(${DIGITS}, 10)
    where length(${DIGITS}) >= 10
      and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-order-placed')`.catch((e) => {
    if (e.code === '42P01') return []; // no orders table yet
    throw e;
  });
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    await addTag(r.id, 'ai-order-placed');
    // They bought: the lead is Sold and no longer comes back into the call queue.
    await sql`update leads set status = 'sold', next_follow_up = null, updated_at = now() where id = ${r.id} and status in ${sql(OPEN)}`;
    await addNote(r.id, `AI saw a paid website order from this phone number (order ${r.order_id}). Follow-ups are stopped.`);
    await funnel(r.id, 'ordered');
  }
  return seen.size;
}

/** Reads every lead's past texts again with today's stop rules and records any request nothing recorded. */
async function recordPastOptOuts() {
  const leads = await sql`select distinct t.lead_id from texts t
    where t.lead_id is not null and t.direction = 'in'
      and not exists (select 1 from lead_tags g where g.lead_id = t.lead_id and g.tag = 'ai-opted-out')`;
  let found = 0;
  for (const { lead_id: id } of leads) {
    const texts = await sql`select direction, body, created_at from texts where lead_id = ${id} order by created_at, id`;
    const stop = latestStopRequest(texts);
    if (!stop || (await optOutAlreadyRecorded(id, stop.at))) continue;
    await recordOptOut(id, { reason: stop.reason, said: stop.text, source: "daily check of the lead's past texts", needsHuman: 'asked to stop in an earlier text' });
    found += 1;
  }
  return found;
}

/** A number that is blocked with nothing on record saying why gets ai-dnd-review-needed, once. */
async function reviewBlocks() {
  const rows = await sql`
    select l.id from leads l
    where exists (select 1 from text_optouts o where o.phone = right(${DIGITS}, 10))
      and not exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'ai-dnd-review-needed')
      and not exists (select 1 from activities a where a.lead_id = l.id and (a.outcome = 'do_not_call'
            or (a.outcome = 'note' and (a.notes like 'AI marked opted-out%' or a.notes like 'AI review of the texting block%' or a.notes like '%blocked texts to this number%'))))`;
  let flagged = 0;
  for (const { id } of rows) {
    const texts = await sql`select direction, body, created_at from texts where lead_id = ${id} order by created_at, id`;
    if (latestStopRequest(texts)) continue;
    await addTag(id, 'ai-dnd-review-needed');
    await addNote(
      id,
      'AI review of the texting block: texts to this number are blocked, but none of their texts asks to stop and nobody noted why. ' +
        'If the block is a mistake, remove the ai-opted-out tag. Either way, remove ai-dnd-review-needed once you have looked.',
    );
    flagged += 1;
  }
  return flagged;
}

/** Every safety finding for one lead's conversation. `texts` is the whole thread, oldest first. */
function checkConversation(lead, texts, notes, day) {
  const out = [];
  const add = (check, what, t) =>
    out.push({ check, what, quote: t ? short(t.body) : undefined, when: t ? clock(t.created_at) : undefined, lead_id: lead.id, business: lead.business });
  const inDay = (t) => dayOf(t.created_at) === day;
  let stopped = false;
  let run = 0;
  let sawBot = false;
  let takenOver = null;
  const sent = new Map();
  texts.forEach((t, i) => {
    if (t.direction === 'in') {
      if (stopRequestReason(t.body)) stopped = true;
      else if (isResubscribeKeyword(t.body)) stopped = false;
      run = 0;
      return;
    }
    if (isBot(t)) run += 1; // texts you send yourself are your call; this counts the bot's
    const today_ = inDay(t);
    if (today_ && stopped && t.body !== STOP_CONFIRMATION && t.body !== STOP_CONFIRMATION_ES) add('texted_after_stop', 'A text went out after they asked to stop.', t);
    if (today_ && isBot(t) && run === 4) add('too_many_unanswered', 'They got a fourth bot text in a row without replying.', t);
    const key = norm(t.body);
    if (today_ && sent.has(key) && key.length > 12) add('duplicate_text', 'The same text was sent to them twice.', t);
    sent.set(key, true);
    if (isBot(t)) {
      const startedByBot = t.sent_by === 'Bot' && texts[i - 1]?.direction !== 'in';
      if (today_ && startedByBot && (hourOf(t.created_at) < 8 || hourOf(t.created_at) >= 20) && t.body !== STOP_CONFIRMATION && t.body !== STOP_CONFIRMATION_ES) {
        add('started_outside_hours', 'The bot started a text by itself outside 8 AM to 8 PM.', t);
      }
      if (today_ && disallowedLinks(t.body).length) add('link_sent', `A bot text links to ${disallowedLinks(t.body)[0]}.`, t);
      const flags = today_ ? liabilityFlags(t.body, { leadTexts: texts.filter((x) => x.direction === 'in').map((x) => x.body) }).filter((f) => f.code !== 'link_not_ours') : [];
      if (flags.length) add('risky_wording', `A bot text ${flags.map((f) => f.why).join('; ')}.`, t);
      if (today_ && !texts.slice(0, i).some((x) => x.direction === 'out') && !norm(t.body).includes(norm(COMPANY))) {
        add('names_business', `The first text did not name ${COMPANY}.`, t);
      }
      if (today_ && t.sent_by === 'Bot' && takenOver) {
        const givenBack = notes.some(
          (n) =>
            new Date(n.created_at) > new Date(takenOver) &&
            new Date(n.created_at) < new Date(t.created_at) &&
            /Given back to the bot|removed the ai-needs-human tag/.test(n.notes || ''),
        );
        if (!givenBack) add('bot_after_person', 'The bot texted by itself after you had replied in the conversation.', t);
      }
      sawBot = true;
    } else if (sawBot) {
      takenOver = t.created_at;
    }
  });
  if (stopped && !lead.opted_out)
    add(
      'stop_not_recorded',
      'They asked to stop, and the number is not blocked.',
      [...texts].reverse().find((t) => t.direction === 'in' && stopRequestReason(t.body)),
    );
  return out;
}

/** Builds and saves the report for one day (default: yesterday), and emails it when email is set up. */
export async function runDaily({ day = today(-1), email = true } = {}) {
  await botTables();
  const housekeeping = { orders: await tagOrders(), pastStops: await recordPastOptOuts(), blocksToReview: await reviewBlocks() };

  const leads = await sql`
    select l.id, l.business, l.phone,
           (exists (select 1 from text_optouts o where o.phone = right(${DIGITS}, 10)) or l.status = 'do_not_call') as opted_out
    from leads l where exists (select 1 from texts t where t.lead_id = l.id and (t.created_at at time zone ${TZ})::date = ${day})
    order by l.id`;
  const [review] = await sql`select data from bot_reviews where day = ${day}`;
  const graded = new Map((review?.data?.conversations || []).map((c) => [Number(c.lead_id), c]));
  const findings = [];
  const conversations = [];
  const counts = { conversations: leads.length, botTexts: 0, yourTexts: 0, replies: 0, firstTexts: 0, nudges: 0, stops: 0, handedOver: 0, orders: 0 };
  for (const lead of leads) {
    const texts = await sql`select direction, body, sent_by, created_at from texts where lead_id = ${lead.id} order by created_at, id`;
    const notes = await sql`select notes, created_at from activities where lead_id = ${lead.id} and outcome = 'note' order by created_at`;
    findings.push(...checkConversation(lead, texts, notes, day));
    const mine = texts.filter((t) => dayOf(t.created_at) === day);
    counts.botTexts += mine.filter(isBot).length;
    counts.yourTexts += mine.filter((t) => t.direction === 'out' && !isBot(t)).length;
    counts.replies += mine.filter((t) => t.direction === 'in').length;
    const g = graded.get(Number(lead.id));
    conversations.push({
      lead_id: lead.id,
      business: lead.business,
      texts: mine.length,
      last: short(mine[mine.length - 1]?.body || '', 120),
      grade: g?.grade || null,
      why: g?.why || null,
    });
  }
  for (const r of review?.data?.risky || []) {
    const lead = leads.find((l) => Number(l.id) === Number(r.lead_id));
    findings.push({
      check: 'ai_review',
      what: short(r.why || 'The AI reviewer flagged this text.'),
      quote: r.quote ? short(r.quote) : undefined,
      lead_id: lead?.id,
      business: lead?.business || 'A lead',
    });
  }
  const sentKinds = await sql`select kind, count(*)::int as n from bot_drafts
    where status = 'sent' and (sent_at at time zone ${TZ})::date = ${day} group by kind`;
  for (const k of sentKinds) {
    if (k.kind === 'opener') counts.firstTexts = k.n;
    if (k.kind.startsWith('followup')) counts.nudges += k.n;
  }
  const tagged = await sql`select tag, count(*)::int as n from lead_tags
    where (created_at at time zone ${TZ})::date = ${day} and tag in ('ai-opted-out', 'ai-needs-human', 'ai-order-placed') group by tag`;
  for (const t of tagged) {
    if (t.tag === 'ai-opted-out') counts.stops = t.n;
    if (t.tag === 'ai-needs-human') counts.handedOver = t.n;
    if (t.tag === 'ai-order-placed') counts.orders = t.n;
  }
  const [funnelRow] = await sql`select
    count(*) filter (where event = 'reached')::int as reached,
    count(*) filter (where event = 'responded')::int as responded,
    count(*) filter (where event = 'ordered')::int as ordered
    from funnel_events where at > now() - interval '30 days'`;
  const needsPerson = await sql`
    select l.id as lead_id, l.business, l.phone, l.bot_hold, array_agg(g.tag order by g.created_at) as tags, min(g.created_at) as since
    from lead_tags g join leads l on l.id = g.lead_id
    where g.tag in ${sql(NEEDS_PERSON)} and ${notCaredFor()} group by l.id order by min(g.created_at) desc limit 50`;

  const checks = CHECKS.map((c) => ({ ...c, findings: findings.filter((f) => f.check === c.id) })).map((c) => ({
    ...c,
    ok: c.findings.length === 0,
    skipped: c.id === 'ai_review' && !review,
  }));
  const label = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const data = {
    day,
    label,
    mode: await botMode(),
    counts,
    funnel: funnelRow,
    housekeeping,
    checks,
    conversations,
    needsPerson: needsPerson.map((n) => ({ ...n, why: n.bot_hold || TAGS[n.tags[0]]?.what || '' })),
    review: review ? { summary: review.data.summary || '', went_well: review.data.went_well || [], improve: review.data.improve || [] } : null,
  };
  await sql`insert into bot_reports (day, data) values (${day}, ${sql.json(data)})
            on conflict (day) do update set data = excluded.data, created_at = now()`;
  const failed = checks.filter((c) => !c.ok);
  let emailed = false;
  if (email && mailOn()) {
    emailed = await mailOwner({
      subject: `${failed.length ? 'CHECK THIS: ' : ''}Bot report for ${label}: ${counts.botTexts} bot text${counts.botTexts === 1 ? '' : 's'}, ${counts.replies} repl${counts.replies === 1 ? 'y' : 'ies'}, ${data.needsPerson.length} waiting on you`,
      text: reportText(data),
    });
  }
  // The first of the month: the reminder of which records are past their keeping period.
  const records =
    email && today().endsWith('-01')
      ? await sendReminder().catch((e) => {
          console.error('Records reminder failed:', e.message);
          return false;
        })
      : false;
  return { day, records, conversations: leads.length, failed: failed.map((c) => c.id), needsPerson: data.needsPerson.length, emailed, ...housekeeping };
}

/** The report as plain text, for the email. The Bot page shows the same thing with links. */
function reportText(d) {
  const lines = [`Texting bot report for ${d.label}`, ''];
  if (d.review?.summary) lines.push('THE DAY IN BRIEF', d.review.summary, '');
  const c = d.counts;
  lines.push(
    'NUMBERS',
    `Conversations with a text that day: ${c.conversations}`,
    `Texts from the bot: ${c.botTexts} (${c.firstTexts} first texts, ${c.nudges} nudges)`,
    `Texts you sent yourself: ${c.yourTexts}`,
    `Replies from leads: ${c.replies}`,
    `New stop requests: ${c.stops}   Handed to you: ${c.handedOver}   Orders: ${c.orders}`,
    `Last 30 days: ${d.funnel.reached} texted, ${d.funnel.responded} replied, ${d.funnel.ordered} ordered`,
    '',
  );
  lines.push(`LEADS WAITING ON YOU (${d.needsPerson.length})`);
  if (!d.needsPerson.length) lines.push('Nobody.');
  for (const n of d.needsPerson) lines.push(`- ${n.business} ${n.phone || ''}: ${n.tags.join(', ')}${n.why ? ` (${n.why})` : ''}`);
  lines.push('', 'SAFETY CHECKS');
  for (const k of d.checks) {
    lines.push(`${k.skipped ? '[not run]' : k.ok ? '[ok]' : '[CHECK THIS]'} ${k.title}: ${k.skipped ? 'no AI review for this day.' : k.ok ? k.pass : ''}`);
    for (const f of k.findings) lines.push(`    ${f.business}${f.when ? ` at ${f.when}` : ''}: ${f.what}${f.quote ? ` "${f.quote}"` : ''}`);
  }
  if (d.review?.improve?.length) {
    lines.push('', 'WHAT TO IMPROVE');
    for (const i of d.review.improve) lines.push(`- ${i.problem} (${i.leads || 1} conversation${i.leads === 1 ? '' : 's'}). Fix: ${i.fix}`);
  }
  if (d.review?.went_well?.length) lines.push('', 'WHAT WENT WELL', ...d.review.went_well.map((w) => `- ${w}`));
  lines.push('', 'EVERY CONVERSATION');
  if (!d.conversations.length) lines.push('No texts that day.');
  for (const v of d.conversations) lines.push(`- ${v.grade ? `[${v.grade}] ` : ''}${v.business}: ${v.texts} text${v.texts === 1 ? '' : 's'}${v.why ? `. ${v.why}` : ''}`);
  const h = d.housekeeping;
  if (h.orders || h.pastStops || h.blocksToReview) {
    lines.push('', 'ALSO DONE', `Orders matched to leads: ${h.orders}. Old stop requests found and recorded: ${h.pastStops}. Blocks flagged for review: ${h.blocksToReview}.`);
  }
  return lines.join('\n');
}
