import { deliveryLabel } from '@/lib/textStatus';
import { lineSaid, numberFacts } from '@/lib/lineCheck';
import { ViewTransition } from 'react';
import Link from 'next/link';
import ClearConversation from '@/components/ClearConversation';
import DeleteLead from '@/components/DeleteLead';
import EditDetails from '@/components/EditDetails';
import Nav from '@/components/Nav';
import ScrollEnd from '@/components/ScrollEnd';
import TagsBox from '@/components/TagsBox';
import TextBox from '@/components/TextBox';
import TakeLead from '@/components/TakeLead';
import TakenCareOf from '@/components/TakenCareOf';
import PhoneSignup from '@/components/PhoneSignup';
import PromoLink from '@/components/PromoLink';
import FlyerEdit from '@/components/FlyerEdit';
import LogCall from '@/components/LogCall';
import Undo from '@/components/Undo';
import { EMAIL_TEMPLATES, filledEmails } from '@/lib/emailWords';
import { emailTemplates } from '@/lib/emailScripts';
import { lastFollowDay } from '@/lib/accessRules';
import { isBusy, withVersion } from '@/lib/flyerEdit';
import { CALL_PACKAGES, orderChoices, orderNo, payLink } from '@/lib/callOrder';
import { guessPick } from '@/lib/phoneSignup';
import { sampleUrl } from '@/lib/samples';
import { botHandles } from '@/lib/myLeads';
import {
  addLeadNote,
  addLeadTag,
  answerNow,
  approveDraft,
  moveToNamedLead,
  pauseConversation,
  markNotInterestedAction,
  undoNotInterestedAction,
  releaseHold,
  removeLeadTag,
  rereadLastText,
  resumeConversation,
  toggleStar,
} from '@/lib/actions';
import { isPartner, mayCallAfterHours, requireAuth, who } from '@/lib/auth';
import LeadTime from '@/components/LeadTime';
import { leadClock } from '@/lib/leadTime';
import { botMode, botTables, kickOn, KINDS } from '@/lib/bot';
import { fmtDate, leadCols, sql, TZ, today } from '@/lib/db';
import { CALL_FLOW, CALL_HINTS, CLOSING, OUTCOMES, STATUSES } from '@/lib/outcomes';
import { leadsAt, pipelineCounts } from '@/lib/pipeline';
import { STEP_NAMES } from '@/lib/pipelineWords';
import { CARED_TAG, inNeedsYou, NEEDS_PERSON, NOT_INTERESTED_TAG, PAUSED_TAG, tagsOf } from '@/lib/tags';
import { BUYING_TAG } from '@/lib/buyingSign';
import { CODE, filled } from '@/lib/templates';
import { codeOf } from '@/lib/people';
import { tenDigits, twilioOn } from '@/lib/twilio';
import Who from '@/components/Who';
import { acting, seenLevel } from '@/lib/access';
import { needsYouRefusal } from '@/lib/accessRules';
import { lockedAmong, phoneLocked } from '@/lib/closer';
import { leadForStranger } from '@/lib/otherNumber';
import TypeSearch from '@/components/TypeSearch';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All conversations' }; // the same words as its tab

// No Unread tab (Thomas, 2026-12-17): the bot answers every text, so "nobody opened it" said nothing; Needs you and Call now show what needs a person.
const TABS = { all: 'All', starred: 'Starred', needs: 'Needs you', hot: 'Call now' };
// "Showing interest" (Thomas, 2026-12-16: text 20, wait 10 minutes, call the ones showing interest):
// they answered the bot in the last day, and nothing says no, stop or already bought. Most replies first.
const HOT_HOURS = 24;
// A buying sign (lib/buyingSign.js) keeps them in Call now for a week, at the top, until called or sold.
const READY_HOURS = 24 * 7;
const NOT_HOT = ['ai-opted-out', 'ai-closed', 'ai-order-placed'];
const DONE_STATUSES = ['sold', 'do_not_call', 'not_interested', 'bad_number'];

const initials = (name) =>
  String(name || '?')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '#';
const hue = (s) => [...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
const Avatar = ({ name, id }) => (
  <span className="avatar" style={/** @type {import('react').CSSProperties} */ ({ '--h': hue(id) })}>
    {initials(name)}
  </span>
);
const pretty = (/** @type {string} */ d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
const day = (/** @type {string | Date} */ d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const clock = (/** @type {string | Date} */ d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const dayLabel = (/** @type {string} */ d) =>
  d === today() ? 'Today' : d === today(-1) ? 'Yesterday' : new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const when = (/** @type {string | Date} */ d) => (day(d) === today() ? clock(d) : dayLabel(day(d)));
// The call card's buttons, for "Log this call" on a conversation (components/LogCall.js). Two hints
// read differently here: the bot is already texting this lead, so Interested sends no first text.
/** @type {Record<string, { label: string, tone: string, kind: string }>} */
const OUTCOME_BY_KEY = OUTCOMES;
/** @type {Record<string, string>} */
const MESSAGES_HINTS = { ...CALL_HINTS, interested: 'They want it. Saved on the lead; no new first text', not_interested: 'Leaves the call queue and Priority rank' };
const callButton = (/** @type {string} */ key) => ({ key, label: OUTCOME_BY_KEY[key].label, hint: MESSAGES_HINTS[key] || '', tone: OUTCOME_BY_KEY[key].tone });
const CALL_KEYS = Object.keys(OUTCOME_BY_KEY).filter((k) => ['call', 'both'].includes(OUTCOME_BY_KEY[k].kind) && k !== 'note');

// The texting inbox: every conversation on the left, the open one in the middle, the business on the right.
export default async function TextsPage({ searchParams }) {
  const me = await requireAuth();
  const partner = !me.viewing && (await isPartner());
  // A salesperson texts only their own leads the bot handed to a person, and does not use the bot's
  // drafts, its tags, Answer now, or anything behind the PIN (Thomas, 2026-12-11; lib/accessRules.js).
  const level = await seenLevel();
  const sales = level === 'sales';
  const own = (await acting()).level === 'partner'; // a partner deletes with their own password, not the PIN
  await botTables();
  const sp = await searchParams;
  const tab = TABS[sp.tab] ? sp.tab : 'all';
  const q = String(sp.q || '')
    .trim()
    .slice(0, 60);
  const tagFilter = String(sp.tag || '')
    .trim()
    .slice(0, 40);
  // Two more chips on the stage row (Thomas, 2026-12-16): "Today" shows only the leads we texted today
  // (Phoenix time), and "Priority rank" puts the lead who has sent the bot the most texts at the top.
  const todayOnly = sp.when === 'today';
  const ranked = sp.sort === 'rank';
  const asked = tenDigits(sp.c);
  // A stop on the pipeline strip opens this page narrowed to the leads at that step.
  const step = STEP_NAMES[sp.step] && sp.step !== 'new' ? sp.step : '';
  const atStep = step ? new Set(await leadsAt(step)) : null;
  // The stage row's numbers: the same counts the side menu shows (asked with the same values, so the
  // page reads them once; no extra database read).
  const counted = await pipelineCounts({ owner: level === 'owner', name: me.name || '', mine: sales ? me.name || '' : '' });
  /** @type {[string, string, string, number?][]} */
  const STAGES = [
    ['', 'All', 'Every conversation'],
    ['waiting', 'Waiting', `${STEP_NAMES.waiting}: got the first text, has not answered`, counted.waiting],
    ['talking', 'Talking', `${STEP_NAMES.talking}: answered, the bot is taking the order`, counted.talking],
    ['pay', 'Pay link', `${STEP_NAMES.pay}: sent the pay link, has not paid`, counted.payLink],
  ];

  const every = await sql`
    select distinct on (t.phone) t.phone, t.direction, t.body, t.created_at, t.status, t.error_code,
           l.id as lead_id, l.business, l.bot_hold, l.starred, l.text_ok, l.status as lead_status, l.owner,
           coalesce((select array_agg(g.tag) from lead_tags g where g.lead_id = l.id), '{}') as tags,
           (select count(*)::int from texts u where u.phone = t.phone and u.direction = 'in' and not u.seen) as unread,
           (select count(*)::int from texts u where u.phone = t.phone and u.direction = 'in') as replies,
           (select max(u.created_at) from texts u where u.phone = t.phone and u.direction = 'in') as replied_at,
           (select max(u.created_at) from texts u where u.phone = t.phone and u.direction = 'out') as texted_at,
           ${sales ? sql`false` : sql`coalesce(public.closer_listed(l.id), false)`} as listed
    from texts t
    left join lateral (select * from leads x where right(regexp_replace(coalesce(x.phone, ''), '\\D', '', 'g'), 10) = t.phone
                       order by x.id desc limit 1) l on true
    order by t.phone, t.created_at desc, t.id desc`;
  // A salesperson sees only the conversations of their own leads, read only except where the bot
  // handed one to a person (Thomas, 2026-12-11).
  const mineOnly = (/** @type {any} */ r) =>
    String(r.owner || '')
      .trim()
      .toLowerCase() ===
    String(me.name || '')
      .trim()
      .toLowerCase();
  // The owner's own "I know them" conversations (lib/closer.js): nobody else may text them
  // until they need a person or went quiet, so nobody else sees them either (Thomas, 2026-12-31: "if they
  // can't message a lead they shouldn't see them", which replaced a partner's read-only view of 12-11).
  const locked = level === 'owner' ? new Set() : await lockedAmong(every.map((/** @type {any} */ r) => r.lead_id).filter(Boolean));
  const visible = every.filter((/** @type {any} */ r) => !locked.has(Number(r.lead_id)));
  const all = sales ? visible.filter(mineOnly) : visible;
  all.sort((/** @type {any} */ a, /** @type {any} */ b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const open = asked && (!sales || all.some((/** @type {any} */ r) => r.phone === asked)) && (level === 'owner' || !(await phoneLocked(asked))) ? asked : '';
  const ro = sales;
  // Opening a conversation marks its replies as read.
  if (open) await sql`update texts set seen = true where phone = ${open} and direction = 'in' and not seen`;
  const mode = await botMode();
  for (const r of all) {
    r.needs = sales ? inNeedsYou(r.tags.filter((t) => t === 'ai-needs-human' || t === CARED_TAG || t === PAUSED_TAG)) : inNeedsYou(r.tags);
    r.paused = r.tags.includes(PAUSED_TAG);
    r.ready = r.tags.includes(BUYING_TAG);
    r.hot =
      Boolean(r.lead_id) &&
      r.replies > 0 &&
      Date.now() - new Date(r.replied_at).getTime() < (r.ready ? READY_HOURS : HOT_HOURS) * 3_600_000 &&
      !r.tags.some((/** @type {string} */ t) => NOT_HOT.includes(t)) &&
      !DONE_STATUSES.includes(r.lead_status);
    r.textedToday = Boolean(r.texted_at) && day(r.texted_at) === today();
    // Gold border (Thomas, 2026-12-11): a partner is needed here, in Needs you or Interested, never bought.
    r.gold = !sales && (r.needs || Boolean(r.listed));
    r.bot =
      Boolean(r.lead_id) && botHandles({ mode, lead: { text_ok: r.text_ok, bot_hold: r.bot_hold, status: r.lead_status }, tags: r.tags, blocked: r.tags.includes('ai-opted-out') });
  }
  // The tab counts are for what the list can show: narrowed to the pipeline step when one is picked.
  const inStep = atStep ? all.filter((r) => atStep.has(Number(r.lead_id))) : all;
  const counts = { needs: inStep.filter((r) => r.needs).length, hot: inStep.filter((r) => r.hot && !r.paused).length };
  const textedToday = inStep.filter((/** @type {any} */ r) => r.textedToday).length;
  const usedTags = [...new Set(all.flatMap((r) => r.tags))].sort();
  const needle = q.toLowerCase();
  const rows = inStep
    .filter((r) => (tab === 'starred' ? r.starred : tab === 'needs' ? r.needs : tab === 'hot' ? r.hot || r.phone === open : true))
    .filter((/** @type {any} */ r) => !todayOnly || r.textedToday || r.phone === open)
    .filter((r) => !tagFilter || r.tags.includes(tagFilter))
    .filter((r) => !needle || `${r.business || ''} ${r.phone} ${r.body}`.toLowerCase().includes(needle));
  // Showing interest: the ones not paused yet first, then most replies, then the newest reply.
  if (tab === 'hot')
    rows.sort(
      (/** @type {any} */ a, /** @type {any} */ b) =>
        Number(a.paused) - Number(b.paused) || Number(b.ready) - Number(a.ready) || b.replies - a.replies || new Date(b.replied_at).getTime() - new Date(a.replied_at).getTime(),
    );
  // Priority rank: the most texts they sent the bot first, then the newest reply (both counted in the list's one read).
  // Not interested in any way is off the Priority rank (it is a list of who to call; Thomas, 2026-12-16):
  // marked by hand, the bot's polite goodbye (ai-closed), or the call card's Not Interested outcome
  // (status not_interested). The open conversation stays so it does not vanish while you read it.
  const notInterested = (/** @type {any} */ r) => r.lead_status === 'not_interested' || r.tags.includes(NOT_INTERESTED_TAG) || r.tags.includes('ai-closed');
  // Asked to stop (the "Asked to stop" tag, or a lead marked Do Not Call) is off the Priority rank too (Thomas, 2026-12-16).
  const askedToStop = (/** @type {any} */ r) => r.tags.includes('ai-opted-out') || r.lead_status === 'do_not_call';
  if (ranked) rows.splice(0, rows.length, ...rows.filter((/** @type {any} */ r) => (!notInterested(r) && !askedToStop(r)) || r.phone === open));
  if (ranked) rows.sort((/** @type {any} */ a, /** @type {any} */ b) => b.replies - a.replies || new Date(b.replied_at || 0).getTime() - new Date(a.replied_at || 0).getTime());
  const href = (over) => {
    const p = new URLSearchParams({
      ...(tab !== 'all' && { tab }),
      ...(todayOnly && { when: 'today' }),
      ...(ranked && { sort: 'rank' }),
      ...(q && { q }),
      ...(tagFilter && { tag: tagFilter }),
      ...(step && { step }),
      ...(open && { c: open }),
      ...over,
    });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return `/texts${p.size ? `?${p}` : ''}`;
  };

  const current = open ? all.find((r) => r.phone === open) : null;
  const [lead] = current?.lead_id ? await sql`select ${sql.unsafe(await leadCols())} from leads l where l.id = ${current.lead_id}` : [];
  const msgs = open
    ? await sql`select t.id, t.direction, t.body, t.status, t.error_code, t.sent_by, t.created_at, t.pictures, t.from_phone,
                                       coalesce((select array_agg(m.token order by m.id) from text_media m where m.text_id = t.id), '{}') as media
                                from texts t where t.phone = ${open} order by t.created_at, t.id`
    : [];
  // Their newest text came in within the last two minutes: the bot, when it answers by itself, is writing.
  const newest = msgs.at(-1);
  const justIn = Boolean(newest && newest.direction === 'in' && Date.now() - new Date(newest.created_at).getTime() < 120_000);
  const [optout] = open ? await sql`select 1 from text_optouts where phone = ${open}` : [];
  const blocked = Boolean(optout) || lead?.status === 'do_not_call';
  // One small read: why texts cannot reach it, and what Twilio's line check said about it.
  const facts = open && !blocked ? await numberFacts(open) : { cant: null, line: null, carrier: null };
  const cantText = facts.cant;
  const lineWords = lineSaid(facts.line, facts.carrier);
  // Their own clock; before 8 AM or after 8 PM there a salesperson gets no Call button (lib/leadTime.js).
  const theirClock = open && !blocked ? leadClock(open) : null;
  const lateCall = Boolean(theirClock?.afterHours) && !(await mayCallAfterHours().catch(() => false));
  const [draft] =
    lead && mode !== 'off'
      ? await sql`select id, body, kind from bot_drafts
    where lead_id = ${lead.id} and status = 'draft' order by id desc limit 1`
      : [];
  const history = lead ? await sql`select outcome, notes, created_at from activities where lead_id = ${lead.id} and outcome <> 'note' order by created_at desc limit 5` : [];
  const notes = lead ? await sql`select notes, by, created_at from activities where lead_id = ${lead.id} and outcome = 'note' order by created_at desc limit 12` : [];
  const tags = lead ? await tagsOf(lead.id) : [];
  const name = lead?.business || (open ? pretty(open) : '');
  // "Not a lead", but their text names a business we just texted: they answered from another number.
  const named = open && !lead && level === 'owner' ? await leadForStranger(open).catch(() => null) : null;
  const textNo = lead ? needsYouRefusal({ level, me: me.name, lead, tags }, 'text') : '';
  // "Signed up on the phone" (Thomas, 2026-12-15): owner and partners record an order taken on a call.
  // Their sample flyers, when we made them some (tokens only, never the videos: one small read).
  const signup = Boolean(lead) && !ro && !blocked && (level === 'owner' || partner);
  const kept = signup ? await sql`select n, token from sample_flyers where lead_id = ${lead.id} and clean is not null order by n` : [];
  // Their order with a pay link and no payment yet: it can be given the promo price here (one small row,
  // and only for a lead that was sent a pay link).
  const [owed] =
    signup && tags.includes('ai-order-link-sent')
      ? await sql`select id, number, status, data->>'package' as package, data->>'price' as price, data->>'promo' as promo from orders
          where data->>'leadId' = ${String(lead.id)} order by created_at desc limit 1`
      : [];
  const owedPkg = owed?.status === 'unpaid' ? CALL_PACKAGES.find((p) => p.id === owed.package) : undefined;
  // "Change their flyer" (Thomas, 2026-12-16): the newest change asked for their samples (one small row, never
  // the files). A changed sample keeps its address, so the change's number goes on the end: a browser that
  // kept the old video fetches the new one.
  const edits = kept.length
    ? await sql`select id, n, ask, status, note, asked_at, before_clean is not null as can_undo from flyer_edits where lead_id = ${lead.id} order by id desc limit 6`
    : [];
  const versionOf = (/** @type {number} */ n) => edits.find((/** @type {any} */ e) => Number(e.n) === n && ['done', 'undone'].includes(e.status))?.id;
  const samples = kept.map((/** @type {any} */ r) => ({ n: Number(r.n), url: withVersion(sampleUrl(String(r.token)), versionOf(Number(r.n))) }));
  const lastEdit = edits[0]
    ? {
        id: Number(edits[0].id),
        n: Number(edits[0].n),
        status: String(edits[0].status),
        note: String(edits[0].note || ''),
        ask: String(edits[0].ask || ''),
        busy: isBusy(edits[0]),
        canUndo: Boolean(edits[0].can_undo),
      }
    : null;
  let lastDay = '';

  return (
    <>
      <Nav current={sales && tab === 'needs' ? 'needs' : 'texts'} stage={step} wide />
      <main id="main" tabIndex={-1} className={`inbox${open ? ' has-open' : ''}`}>
        <aside className="pane inbox-list">
          <div className="pane-head">
            <h1>Inbox</h1>
          </div>
          {/* Switching tabs closes the open conversation, so it never looks like part of a tab it is not in (Thomas, 2026-12-12). */}
          <div className="inbox-tabs">
            {Object.entries(TABS)
              .filter(([key]) => !(sales && key === 'starred'))
              .map(([key, label]) => (
                <Link prefetch={false} key={key} href={href({ tab: key === 'all' ? '' : key, c: '' })} className={tab === key ? 'on' : ''}>
                  {label}
                  {counts[key] ? <span className="count hot">{counts[key]}</span> : null}
                </Link>
              ))}
          </div>
          {/* First text, Order by text and Pay are one Messages place: each stage is a filter here, with its count. */}
          <nav className="stagebar" aria-label="Stage">
            {STAGES.map(([key, label, about, n]) => (
              <Link
                prefetch={false}
                key={key || 'all'}
                href={href({ step: key })}
                title={about}
                className={step === key ? 'on' : ''}
                aria-current={step === key ? 'true' : undefined}
              >
                {label}
                {n !== undefined && <span className="n">{n}</span>}
              </Link>
            ))}
          </nav>
          {/* Today and Priority rank (Thomas, 2026-12-16): their own row, so they are never scrolled out of sight. */}
          <nav className="stagebar stagebar-more" aria-label="Today and priority">
            <Link
              prefetch={false}
              href={href({ when: todayOnly ? '' : 'today' })}
              title="Only the leads we texted today"
              className={todayOnly ? 'on' : ''}
              aria-current={todayOnly ? 'true' : undefined}
            >
              Today
              <span className="n">{textedToday}</span>
            </Link>
            <Link
              prefetch={false}
              href={href({ sort: ranked ? '' : 'rank' })}
              title="Most texts sent to the bot first"
              className={ranked ? 'on' : ''}
              aria-current={ranked ? 'true' : undefined}
            >
              Priority rank
            </Link>
          </nav>
          <form className="inbox-search">
            {tab !== 'all' && <input type="hidden" name="tab" value={tab} />}
            {tagFilter && <input type="hidden" name="tag" value={tagFilter} />}
            {step && <input type="hidden" name="step" value={step} />}
            {todayOnly && <input type="hidden" name="when" value="today" />}
            {ranked && <input type="hidden" name="sort" value="rank" />}
            <input name="q" type="search" defaultValue={q} placeholder="Search name, number or message" aria-label="Search conversations" />
            <TypeSearch />
          </form>
          {usedTags.length > 0 && (
            <details className="tagfilter" open={Boolean(tagFilter)}>
              <summary>
                {tagFilter ? (
                  <>
                    Tag: <b>{tagFilter}</b>
                  </>
                ) : (
                  'Filter by tag'
                )}
              </summary>
              <div>
                <Link prefetch={false} href={href({ tag: '' })} className={tagFilter ? '' : 'on'}>
                  any
                </Link>
                {usedTags.map((t) => (
                  <Link prefetch={false} key={t} href={href({ tag: t })} className={tagFilter === t ? 'on' : ''}>
                    {t}
                  </Link>
                ))}
              </div>
            </details>
          )}
          <ul className="convos">
            {!rows.length && <li className="none">{all.length ? 'Nothing here.' : 'No texts yet. Conversations show up here once you or the bot send one.'}</li>}
            {rows.map((r) => (
              <li key={r.phone}>
                <Link prefetch={false} href={href({ c: r.phone })} className={`convo${r.phone === open ? ' on' : ''}${r.unread ? ' unread' : ''}${r.gold ? ' gold' : ''}`}>
                  {/* The picture flies between the list and the open conversation (same view-transition name). */}
                  {r.phone === open ? (
                    <Avatar name={r.business} id={r.phone} />
                  ) : (
                    <ViewTransition name={`convo-${r.phone}`} share="morph" default="none">
                      <Avatar name={r.business} id={r.phone} />
                    </ViewTransition>
                  )}
                  <span className="convo-main">
                    <span className="convo-top">
                      <b>{r.business || pretty(r.phone)}</b>
                      <small>{when(r.created_at)}</small>
                    </span>
                    <span className="convo-sub">
                      <small>
                        {r.direction === 'out' ? 'You: ' : ''}
                        {r.body.slice(0, 90) || 'Picture'}
                      </small>
                      {r.unread > 0 && <span className="badge">{r.unread}</span>}
                      {deliveryLabel(r)?.bad && (
                        <span className="tag bad" title={deliveryLabel(r)?.text}>
                          Not delivered
                        </span>
                      )}
                      {((tab === 'hot' && r.hot) || (ranked && r.replies > 0)) && (
                        <span className="tag hot-chip" title="Texts they sent us">
                          {r.replies} {r.replies === 1 ? 'reply' : 'replies'} · {when(r.replied_at)}
                        </span>
                      )}
                      {r.ready && !r.paused && (
                        <span className="tag good" title="They asked the price or how it works, picked a flyer, or gave an email: call them">
                          Ready to buy
                        </span>
                      )}
                      {r.paused && <span className="tag paused-chip">Paused</span>}
                      {r.needs && <span className="tag warn">Needs you</span>}
                      {!r.needs && r.gold && <span className="tag gold">Interested, never bought</span>}
                      {r.bot && (
                        <span className="tag bot-chip" title="The bot is handling this conversation">
                          <span className="bot-live-dot" aria-hidden="true" /> Bot
                        </span>
                      )}
                      {r.starred && (
                        <span className="star on" aria-label="Starred">
                          ★
                        </span>
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>

        <section className="pane inbox-thread">
          {!open && <div className="none big">Pick a conversation on the left.</div>}
          {open && (
            <>
              <div className="pane-head">
                <Link prefetch={false} href={href({ c: '' })} className="back" aria-label="Back to the list">
                  ‹
                </Link>
                <ViewTransition name={`convo-${open}`} share="morph" default="none">
                  <Avatar name={lead?.business} id={open} />
                </ViewTransition>
                <h2>{name}</h2>
                {lead && !ro && (
                  <form action={toggleStar}>
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <button className={`iconbtn star${lead.starred ? ' on' : ''}`} title={lead.starred ? 'Remove star' : 'Star this conversation'}>
                      {lead.starred ? '★' : '☆'}
                    </button>
                  </form>
                )}
                {/* Pause conversation (Thomas, 2026-12-16): stop the bot right now, then call them. */}
                {lead && !ro && !blocked && (level === 'owner' || partner) && current?.bot && (
                  <form action={pauseConversation}>
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <button className="btn pause-btn" title="The bot stops texting them right now, even mid-conversation, until you resume it">
                      <span aria-hidden="true">❚❚</span> Pause conversation
                    </button>
                  </form>
                )}
                {/* Not interested (Thomas, 2026-12-16): they said no in the conversation, so mark it and stop everything. */}
                {lead &&
                  !ro &&
                  !blocked &&
                  (level === 'owner' || partner) &&
                  !tags.includes(NOT_INTERESTED_TAG) &&
                  !['not_interested', 'sold', 'do_not_call'].includes(lead.status) && (
                    <form action={markNotInterestedAction}>
                      <input type="hidden" name="lead_id" value={lead.id} />
                      <button
                        className="btn not-int-btn"
                        title="Status Not interested: no more texts, nudges or emails, and out of Call now, Needs you and Call today. You can undo it."
                      >
                        <span aria-hidden="true">✕</span> Not interested
                      </button>
                    </form>
                  )}
                {!blocked && !lateCall && (
                  <a className="btn" href={`tel:+1${open}`}>
                    Call
                  </a>
                )}
                {theirClock && <LeadTime zone={theirClock.zone} first={`${theirClock.time} ${theirClock.abbr}`} late={theirClock.afterHours} why={theirClock.why} />}
                {lead && (
                  <Link prefetch={false} className="btn details-link" href={`/leads/${lead.ref}`}>
                    Details
                  </Link>
                )}
              </div>
              <div className="thread">
                {msgs.map((m) => {
                  const d = day(m.created_at);
                  const sep = d !== lastDay;
                  lastDay = d;
                  return (
                    <div key={m.id} className="msg-wrap">
                      {sep && (
                        <div className="daysep">
                          <span>{dayLabel(d)}</span>
                        </div>
                      )}
                      <div className={`msg ${m.direction}`}>
                        {m.direction === 'in' && <Avatar name={lead?.business} id={open} />}
                        <div>
                          {m.media.map((token) => (
                            <a key={token} href={`/api/pictures/${token}`} target="_blank" rel="noreferrer">
                              <img className="bubble-pic" src={`/api/pictures/${token}`} alt="Picture they texted" />
                            </a>
                          ))}
                          {(m.pictures || []).map((url) =>
                            // Videos: the example .mp4s, and the sample flyers made for this business (app/api/sample).
                            /\.mp4$|\/api\/sample\//.test(url) ? (
                              <video key={url} className="bubble-pic ours" src={url} controls muted loop playsInline preload="metadata" />
                            ) : (
                              <a key={url} href={url} target="_blank" rel="noreferrer">
                                <img className="bubble-pic ours" src={url} alt="Example flyer sent with this text" />
                              </a>
                            ),
                          )}
                          {m.body && <p className="bubble-text">{m.body}</p>}
                          <small>
                            {m.direction === 'out' && <b className={/^Bot/.test(m.sent_by || '') ? 'by bot' : 'by'}>{m.sent_by ? <Who name={m.sent_by} /> : 'You'}</b>}
                            {m.direction === 'out' ? ' · ' : ''}
                            {clock(m.created_at)}
                            {m.from_phone && <> · from {pretty(m.from_phone)}</>}
                            {deliveryLabel(m) && (
                              <>
                                {' '}
                                · <span className={`delivery ${deliveryLabel(m)?.bad ? 'bad' : deliveryLabel(m)?.text === 'Delivered' ? 'ok' : ''}`}>{deliveryLabel(m)?.text}</span>
                              </>
                            )}
                          </small>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {/* Their reply just came in and the bot answers this lead by itself: three moving dots. */}
                {mode === 'on' && lead && lead.text_ok && !lead.bot_hold && !blocked && justIn && (
                  <div className="msg out typing" role="status" aria-label="The bot is writing a reply">
                    <span className="bubble-text">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                )}
                <ScrollEnd count={msgs.length} />
              </div>
              <div className="composer">
                {blocked && <p className="notice">This number asked not to be contacted, so texting is off for it.</p>}
                {cantText && (
                  <p className="notice">
                    <b>Texts can&apos;t reach this number:</b> {cantText}. Nothing more is sent to it. Call them and ask for a cell number, then put it in the lead&apos;s details.
                    {lineWords && <> Twilio&apos;s line check said: {lineWords}.</>}
                  </p>
                )}
                {!lead && named && (
                  <form action={moveToNamedLead} className="notice row">
                    <input type="hidden" name="phone" value={open} />
                    <span className="grow">
                      <b>This looks like {named.business} answering from another number.</b> We texted them at {pretty(named.phone)}. Move it there and the bot carries on as if
                      they had answered that number.
                    </span>
                    <button className="btn primary">Move to {named.business}</button>
                  </form>
                )}
                {!blocked && !lead && !named && <p className="muted">This number is not one of your leads, so you can read it but not reply from here.</p>}
                {lead && tags.includes(NOT_INTERESTED_TAG) && (
                  <form action={undoNotInterestedAction} className="notice row not-int-note">
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <span className="grow">
                      <b>Marked not interested.</b> Nothing more is sent to {lead.business}, and they are out of Call now, Needs you and Call today. If they text again the bot
                      still answers.
                    </span>
                    {!ro && (level === 'owner' || partner) && <button className="btn">Undo</button>}
                  </form>
                )}
                {!blocked && lead && tags.includes(PAUSED_TAG) && (
                  <form action={resumeConversation} className="notice row paused-note">
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <span className="grow">
                      <b>Paused.</b> The bot sends nothing to {lead.business} (no replies, nudges or emails) until you resume it. Call them now.
                    </span>
                    {!ro && (level === 'owner' || partner) && <button className="btn">Resume bot</button>}
                  </form>
                )}
                {!blocked && lead?.bot_hold && !ro && !tags.includes(PAUSED_TAG) && (
                  <form action={releaseHold} className="notice row">
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <span className="grow">
                      <b>The bot left this one for you:</b> {lead.bot_hold}.
                    </span>
                    <button className="btn">Give back to bot</button>
                  </form>
                )}
                {/* Needs you is a partner's to take (Thomas, 2026-12-11): taking it makes the lead theirs (lib/closer.js). */}
                {!blocked && lead && partner && (tags.some((t) => NEEDS_PERSON.includes(t)) || current?.listed) && (
                  <div className="notice row">
                    <span className="grow">
                      {tags.includes('closer-taken') ? (
                        <>This lead was taken from Needs you or Interested, never bought.</>
                      ) : (
                        <>
                          <b>Take this lead</b> to make it yours: a sale on it is paid at your closer share.
                        </>
                      )}
                    </span>
                    {!tags.includes('closer-taken') && <TakeLead leadId={Number(lead.id)} />}
                  </div>
                )}
                {/* Taken care of (Thomas, 2026-12-12): the owner or a partner writes how this Needs you lead was handled, and may take it out of Needs you. */}
                {!blocked && lead && !ro && inNeedsYou(tags) && (
                  <div className="notice row">
                    <span className="grow">
                      <b>Handled this one?</b> Say how, and take it out of Needs you if nothing more is needed.
                    </span>
                    <TakenCareOf key={lead.id} leadId={Number(lead.id)} />
                  </div>
                )}
                {!blocked && lead && !ro && tags.includes(CARED_TAG) && (
                  <p className="notice">
                    <b>Taken care of.</b> This lead is out of Needs you (how it was handled is in the notes). It comes back if they text again.
                  </p>
                )}
                {!blocked && draft && !lead.bot_hold && !ro && (
                  <form action={approveDraft} className="botdraft">
                    <input type="hidden" name="draft_id" value={draft.id} />
                    <span className="group-title">The bot wrote this {KINDS[draft.kind] || 'text'}. Edit it if you like.</span>
                    <textarea name="body" rows={2} defaultValue={draft.body} />
                    <div className="row">
                      <button className="btn primary" name="do" value="send">
                        Send the bot's text
                      </button>
                      <button className="btn" name="do" value="dismiss">
                        Dismiss
                      </button>
                    </div>
                  </form>
                )}
                {/* Log this call (Thomas, 2026-12-16): what happened on a call made from this conversation, with the call card's own buttons. */}
                {lead && !ro && lead.status !== 'do_not_call' && (
                  <LogCall
                    key={`l${lead.id}`}
                    leadId={Number(lead.id)}
                    last={(() => {
                      const h = history.find((/** @type {any} */ x) => CALL_KEYS.includes(x.outcome));
                      return h ? { label: OUTCOME_BY_KEY[h.outcome].label, when: when(h.created_at) } : null;
                    })()}
                    flows={lateCall ? [] : CALL_FLOW.map((f) => ({ id: f.id, title: f.title, hint: f.hint, items: f.items.map(callButton) }))}
                    closing={CLOSING.map(callButton)}
                    buy={{
                      packages: orderChoices(),
                      code: (await codeOf(await who())) || CODE,
                      service: lead.trade || '',
                      email: lead.email || '',
                      business: lead.business,
                      phone: lead.phone || '',
                    }}
                    ask={{
                      email: lead.email || '',
                      business: lead.business,
                      subject: filledEmails(lead, (await codeOf(await who())) || CODE, me.name || '', await emailTemplates().catch(() => EMAIL_TEMPLATES))[0].subject,
                    }}
                    firstDay={today()}
                    lastDay={lastFollowDay(today())}
                  />
                )}
                {!blocked && !cantText && lead && textNo && <p className="muted">{textNo}</p>}
                {!blocked &&
                  !cantText &&
                  lead &&
                  !textNo &&
                  (twilioOn() ? (
                    <TextBox
                      key={lead.id}
                      leadId={lead.id}
                      templates={filled(lead, await codeOf(await who()))}
                      rows={2}
                      botHandling={botHandles({ mode, lead, tags, blocked })}
                      ownPassword={partner}
                    />
                  ) : (
                    <p className="muted">Texting is not switched on yet.</p>
                  ))}
              </div>
            </>
          )}
        </section>

        <aside className="pane inbox-info">
          {open && (
            <>
              <div className="pane-head">
                <h3>Details</h3>
              </div>
              <div className="info">
                <div className="info-top">
                  <Avatar name={lead?.business} id={open} />
                  <div>
                    <b>{name}</b>
                    {lead && <small>{[lead.trade, lead.city].filter(Boolean).join(' · ') || 'Local business'}</small>}
                  </div>
                </div>
                <div className="tags">
                  {lead && <span className={`pill s-${lead.status}`}>{STATUSES[lead.status] || lead.status}</span>}
                  {lead?.source === 'import' && <span className="tag">Imported</span>}
                  {!lead && <span className="tag">Not a lead</span>}
                </div>
                <dl>
                  <dt>Phone</dt>
                  <dd>{lateCall ? pretty(open) : <a href={`tel:+1${open}`}>{pretty(open)}</a>}</dd>
                  {lead?.email && (
                    <>
                      <dt>Email</dt>
                      <dd>{lead.email}</dd>
                    </>
                  )}
                  {lead?.next_follow_up && (
                    <>
                      <dt>Follow up</dt>
                      <dd>{fmtDate(lead.next_follow_up)}</dd>
                    </>
                  )}
                  {lead && (
                    <>
                      <dt>Bot</dt>
                      <dd>
                        {mode === 'off'
                          ? 'Off'
                          : blocked
                            ? 'Stopped: they opted out'
                            : tags.includes(PAUSED_TAG)
                              ? 'Paused so you can call'
                              : lead.bot_hold
                                ? 'Waiting for you'
                                : !lead.text_ok
                                  ? 'Not its lead (no eligible tag)'
                                  : mode === 'on'
                                    ? 'Answering by itself'
                                    : 'Writing drafts for you'}
                      </dd>
                    </>
                  )}
                  <dt>Texts</dt>
                  <dd>{blocked ? 'Blocked (do not disturb)' : cantText ? "Can't reach this number" : 'Allowed'}</dd>
                  {lineWords && (
                    <>
                      <dt>Line</dt>
                      <dd>{lineWords}</dd>
                    </>
                  )}
                </dl>
                {signup && samples.length > 0 && (
                  <FlyerEdit key={`f${lead.id}`} leadId={Number(lead.id)} owner={level === 'owner'} samples={samples} picked={guessPick(msgs)} last={lastEdit} />
                )}
                {owedPkg && (
                  <PromoLink
                    key={`o${owed.id}`}
                    leadId={Number(lead.id)}
                    order={{
                      id: String(owed.id),
                      no: orderNo(owed.number, owed.id),
                      name: owedPkg.name,
                      price: Number(owed.price).toFixed(2),
                      promo: Boolean(owed.promo),
                      promoPrice: owedPkg.promo,
                      link: payLink(owed.id),
                    }}
                  />
                )}
                {signup && (
                  <PhoneSignup
                    key={`p${lead.id}`}
                    leadId={Number(lead.id)}
                    packages={orderChoices()}
                    code={(await codeOf(await who())) || CODE}
                    service={lead.trade || ''}
                    email={lead.email || ''}
                    business={lead.business || ''}
                    phone={lead.phone || ''}
                    samples={samples}
                    picked={samples.length ? guessPick(msgs) : null}
                  />
                )}
                {lead && !ro && <EditDetails key={`e${lead.id}`} lead={lead} />}

                {lead && (
                  <>
                    <h4>Tags</h4>
                    <TagsBox leadId={lead.id} tags={tags} readOnly={ro} />
                    {/* Read only for a salesperson here (Thomas, 2026-12-11): they reply under Needs you, nothing else. */}
                    {!ro && (
                      <div className="info-actions">
                        {!tags.includes('ai-outreach-eligible') && !blocked && !sales && (
                          <form action={addLeadTag}>
                            <input type="hidden" name="lead_id" value={lead.id} />
                            <input type="hidden" name="tag" value="ai-outreach-eligible" />
                            <button className="link">They said yes to texts: let the bot handle them</button>
                          </form>
                        )}
                        {!(blocked && sales) && (
                          <form action={blocked ? removeLeadTag : addLeadTag}>
                            <input type="hidden" name="lead_id" value={lead.id} />
                            <input type="hidden" name="tag" value="ai-opted-out" />
                            <button className="link">{blocked ? 'Allow texts again (they asked to hear from you)' : 'Block texts to this number (do not disturb)'}</button>
                          </form>
                        )}
                        {!sales && mode !== 'off' && kickOn() && tags.includes('ai-outreach-eligible') && !lead.bot_hold && !blocked && (
                          <form action={answerNow}>
                            <input type="hidden" name="phone" value={open} />
                            <button className="link">Have the bot work on this lead now</button>
                          </form>
                        )}
                        {level === 'owner' && mode !== 'off' && lead && !lead.bot_hold && !blocked && newest?.direction === 'in' && (
                          <form action={rereadLastText}>
                            <input type="hidden" name="phone" value={open} />
                            <button className="link">Have the bot read their last text again</button>
                          </form>
                        )}
                      </div>
                    )}

                    <h4>Notes</h4>
                    {!ro && (
                      <form action={addLeadNote} className="addnote">
                        <input type="hidden" name="lead_id" value={lead.id} />
                        <textarea name="note" rows={2} placeholder="Add a note" required />
                        <button className="btn">Save note</button>
                      </form>
                    )}
                    <ul className="notes">
                      {!notes.length && <li className="muted">No notes yet. The bot leaves one whenever it stops, tags or flags something.</li>}
                      {notes.map((n, i) => (
                        <li key={i}>
                          <p>{n.notes}</p>
                          <small className="muted">
                            {n.by || 'You'} · {when(n.created_at)}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {history.length > 0 && (
                  <>
                    <h4>Recent activity</h4>
                    <ul className="history">
                      {history.map((h, i) => (
                        <li key={i}>
                          <b>{OUTCOMES[h.outcome]?.label || h.outcome}</b> <span className="muted">{when(h.created_at)}</span>
                          {h.notes && <div className="muted clip">{h.notes}</div>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {lead && (
                  <Link prefetch={false} className="btn full" href={`/leads/${lead.ref}`}>
                    Open the full lead
                  </Link>
                )}
                {msgs.length > 0 && !ro && <ClearConversation key={open} phone={open} name={name} own={own} />}
                {lead && !ro && <DeleteLead key={`d${lead.id}`} leadId={lead.id} name={name} own={own} />}
              </div>
            </>
          )}
        </aside>
      </main>
      {open && lead && !ro && <Undo />}
    </>
  );
}
