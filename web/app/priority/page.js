import Link from 'next/link';
import Nav from '@/components/Nav';
import LeadTime from '@/components/LeadTime';
import MissedByBot from '@/components/MissedByBot';
import ResendSamples from '@/components/ResendSamples';
import PinLead from '@/components/PinLead';
import PriorityOutcome from '@/components/PriorityOutcome';
import ScrollEnd from '@/components/ScrollEnd';
import SourceTag from '@/components/SourceTag';
import SpanishMark from '@/components/SpanishMark';
import TagsBox from '@/components/TagsBox';
import Timeline from '@/components/Timeline';
import Undo from '@/components/Undo';
import Who from '@/components/Who';
import { acting, salesAway } from '@/lib/access';
import { lastFollowDay } from '@/lib/accessRules';
import { requireAuth, who } from '@/lib/auth';
import { botMode } from '@/lib/bot';
import { CALL_PACKAGES } from '@/lib/callOrder';
import { reminderPhone, remindersOn } from '@/lib/callBackText';
import { showPhone } from '@/lib/profileRules';
import { TZ, fmtDate, leadCols, sql, today } from '@/lib/db';
import { EMAIL_TEMPLATES, filledEmails } from '@/lib/emailWords';
import { emailTemplates } from '@/lib/emailScripts';
import { isBusy, withVersion } from '@/lib/flyerEdit';
import { AFTER_HOURS_LABEL, CALL_FROM, CALL_UNTIL, callableFirst, leadClock } from '@/lib/leadTime';
import { logged } from '@/lib/log';
import { CALL_FLOW, CALL_HINTS, CLOSING, OUTCOMES, STATUSES } from '@/lib/outcomes';
import { codeOf } from '@/lib/people';
import { guessPick } from '@/lib/phoneSignup';
import { laterCallBacks, priorityLeads, spanishOf } from '@/lib/priority';
import { setEnglishOnly } from '@/lib/priorityActions';
import { cookies } from 'next/headers';
import { PRIORITY_ANSWERED, PRIORITY_HINTS, callBackDue, callBackOverdue, callBackWords, emailFromTexts } from '@/lib/priorityRules';
import { sampleUrl } from '@/lib/samples';
import { PAUSED_TAG, tagsOf } from '@/lib/tags';
import { CODE } from '@/lib/templates';
import { safeTimeline } from '@/lib/timeline';
import { deliveryLabel } from '@/lib/textStatus';
import { tenDigits } from '@/lib/twilio';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Priority Leads' };

/** @type {Record<string, { label: string, tone: string }>} */
const OUT = OUTCOMES;
/** @type {Record<string, string>} */
const HINTS = { ...CALL_HINTS, ...PRIORITY_HINTS, not_interested: 'Leaves Priority Leads and the call queue' };
const button = (/** @type {string} */ key) => ({ key, label: OUT[key].label, hint: HINTS[key] || '', tone: OUT[key].tone });
const FLOWS = CALL_FLOW.map((f) => ({ id: f.id, title: f.title, hint: f.hint, items: (f.id === 'answered' ? PRIORITY_ANSWERED : f.items).map(button) }));

const pretty = (/** @type {string} */ d) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);
const day = (/** @type {string | Date} */ d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const clock = (/** @type {string | Date} */ d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const dayLabel = (/** @type {string} */ d) =>
  d === today() ? 'Today' : d === today(-1) ? 'Yesterday' : new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const when = (/** @type {string | Date} */ d) => (day(d) === today() ? clock(d) : dayLabel(day(d)));
const texts = (/** @type {number} */ n) => `${n} ${n === 1 ? 'text' : 'texts'}`;

// Priority Leads (Thomas, 2026-12-17): a pipeline step between Messages and Flyer made. Three columns:
// on the left the call card of the lead to call now (like Call today, with only these leads under it),
// in the middle that one lead's text conversation and nothing else (so it is never mistaken for another
// lead's), on the right its details with the timeline. Owner and partners.
// The order is "Priority rank": the most texts sent to the bot first. A lead that texts again jumps up
// on the next refresh, but the one you are calling stays on screen (?l=) until you log what happened.
/** @param {{ searchParams: Promise<Record<string, string>> }} props */
export default async function PriorityPage({ searchParams }) {
  const me = await requireAuth();
  await salesAway();
  const owner = (await acting()).level === 'owner';
  const sp = await searchParams;
  const now = new Date();
  const all = await priorityLeads(now).catch(logged('Priority Leads: priorityLeads()', []));
  // "English only" (Thomas, 2026-12-17): Spanish leads (their ad or their texts) are left out while it is on.
  const englishOnly = (await cookies()).get('pl_english')?.value === '1';
  const spanish = englishOnly ? await spanishOf(all.map((/** @type {any} */ l) => Number(l.id))).catch(logged('Priority Leads: spanishOf()', new Set())) : new Set();
  // No calls after hours (Thomas, 2026-12-18): leads it is before 8 AM or after 8 PM for go after the
  // ones that can be called now (each group keeps its order), so the one on top can be called.
  const list = /** @type {typeof all} */ (
    callableFirst(
      all.filter((/** @type {any} */ l) => !spanish.has(Number(l.id))),
      now,
    )
  );
  const later = await laterCallBacks(now).catch(logged('Priority Leads: laterCallBacks()', []));
  // Where this person's call-back reminder texts go (what they typed last time, else their profile).
  const remindPhone = await reminderPhone(await who()).catch(() => '');
  // ?l= holds the lead's long random id (leads.ref), never its row number, so lead links cannot be counted through.
  const pinned = /^[0-9a-f]{32}$/.test(String(sp.l || '')) ? String(sp.l) : '';
  const top = (pinned && list.find((/** @type {any} */ l) => String(l.ref) === pinned)) || list[0] || null;
  const rest = list.filter((/** @type {any} */ l) => l !== top);
  const jumped = top && list[0] && list[0] !== top && pinned ? list[0] : null;

  const [lead] = top ? await sql`select ${sql.unsafe(await leadCols())} from leads l where l.id = ${top.id}` : [];
  const phone = lead ? tenDigits(lead.phone) || '' : '';
  // Only this lead's texts: by its number, the same as the Messages conversation (never another lead's).
  const msgs = phone
    ? await sql`select t.id, t.direction, t.body, t.status, t.error_code, t.sent_by, t.created_at, t.pictures, t.from_phone,
                       coalesce((select array_agg(m.token order by m.id) from text_media m where m.text_id = t.id), '{}') as media
                from texts t where t.phone = ${phone} order by t.created_at, t.id`
    : [];
  const tags = lead ? await tagsOf(lead.id) : [];
  const events = lead ? await safeTimeline(lead) : [];
  const theirClock = phone ? leadClock(phone) : null;
  const mode = lead ? await botMode().catch(() => 'off') : 'off';
  // Their sample flyers (tokens only), for the order form and the change popup.
  const kept = lead ? await sql`select n, token from sample_flyers where lead_id = ${lead.id} and clean is not null order by n` : [];
  const edits = kept.length ? await sql`select id, n, status, asked_at from flyer_edits where lead_id = ${lead.id} order by id desc limit 6` : [];
  const versionOf = (/** @type {number} */ n) => edits.find((/** @type {any} */ e) => Number(e.n) === n && ['done', 'undone'].includes(e.status))?.id;
  const samples = kept.map((/** @type {any} */ r) => ({ n: Number(r.n), url: withVersion(sampleUrl(String(r.token)), versionOf(Number(r.n))) }));
  // Every sample they were sent (some older ones have no clean copy), for "Send the samples again".
  const [{ sent: sampleCount = 0 } = {}] = lead ? await sql`select count(*)::int as sent from sample_flyers where lead_id = ${lead.id}` : [];
  const changing = edits.some((/** @type {any} */ e) => isBusy(e));
  const code = lead ? (await codeOf(await who()).catch(() => null)) || CODE : CODE;
  const scripts = lead ? await emailTemplates().catch(() => EMAIL_TEMPLATES) : EMAIL_TEMPLATES;
  const email = lead ? lead.email || emailFromTexts(msgs) : '';
  const notes = lead ? await sql`select notes, by, created_at from activities where lead_id = ${lead.id} and outcome = 'note' order by created_at desc limit 6` : [];
  let lastDay = '';

  return (
    <>
      <Nav current="priority" wide />
      <main id="main" tabIndex={-1} className="pl-page">
        <div className="pagehead pl-head">
          <div>
            <h1>Priority Leads</h1>
            <p className="muted">
              The Facebook Campaign 5.0 and 6.0 leads who texted the bot, the most texts first. Call the one on top. A lead that texts again moves up, and a call back comes back to
              the top at its time.
            </p>
          </div>
          <div className="pl-side">
            <p className="pl-count">
              <b>{list.length}</b> to call
            </p>
            <form action={setEnglishOnly} className="pl-lang">
              <input type="hidden" name="on" value={englishOnly ? '0' : '1'} />
              <button className={`switch${englishOnly ? ' on' : ''}`} role="switch" aria-checked={englishOnly}>
                <span className="knob" aria-hidden="true" />
                English only
              </button>
              {englishOnly && spanish.size > 0 && <small className="muted">{spanish.size} Spanish hidden</small>}
            </form>
          </div>
        </div>
        {top && <PinLead id={String(top.ref)} />}
        {jumped && (
          <Link prefetch={false} href={`/priority?l=${jumped.ref}`} className="notice pl-jumped" role="status">
            <b>{jumped.business}</b> moved to the top ({texts(jumped.replies)}). Finish this call first, or open them now →
          </Link>
        )}
        {!top && (
          <div className="empty all-done">
            <b>Nobody to call right now.</b>
            <br />A lead comes here when they text the bot, and comes back when they text again or their call back is due.
          </div>
        )}
        {top && lead && (
          <div className="pl-cols">
            {/* Left: the call card, like Call today's, and only these leads under it. */}
            <section className="pl-left" aria-label="Who to call">
              <article className={`card lead callcard${theirClock?.afterHours ? ' after-hours' : ''}`}>
                <header className="cc-head">
                  <div>
                    <h2>
                      <Link prefetch={false} href={`/leads/${lead.ref}`}>
                        {lead.business}
                      </Link>
                      <SpanishMark lead={lead} />
                    </h2>
                    <p className="muted">
                      <SourceTag lead={lead} />
                      {[lead.trade, lead.city].filter(Boolean).join(' · ')}
                    </p>
                    {theirClock && (
                      <p className="cc-clock">
                        <LeadTime zone={theirClock.zone} first={`${theirClock.time} ${theirClock.abbr}`} late={theirClock.afterHours} mark={false} why={theirClock.why} />
                      </p>
                    )}
                  </div>
                  <span className="pills">
                    {callBackDue(top, now) && (
                      <span className={`pill pl-due${callBackOverdue(top, now) ? ' overdue' : ''}`}>{callBackOverdue(top, now) ? 'Overdue call back' : 'Call back now'}</span>
                    )}
                    <span className="pill hot-chip">
                      {texts(top.replies)} · last {when(/** @type {any} */ (top.replied_at))}
                    </span>
                    {theirClock?.afterHours && <span className="pill after-hours">{AFTER_HOURS_LABEL}</span>}
                    {tags.includes(PAUSED_TAG) && <span className="pill">Bot paused</span>}
                    <span className={`pill s-${lead.status}`}>{/** @type {Record<string, string>} */ (STATUSES)[lead.status] || lead.status}</span>
                  </span>
                </header>
                <div className="cc-reach">
                  {phone && theirClock?.afterHours ? (
                    <span className="callbtn taken" aria-disabled="true">
                      <span>{AFTER_HOURS_LABEL}</span>
                      {lead.phone}
                    </span>
                  ) : phone ? (
                    <a className="callbtn" href={`tel:+1${phone}`}>
                      <span>Call</span>
                      {lead.phone}
                    </a>
                  ) : (
                    <span className="cc-phone">No phone number</span>
                  )}
                  {lead.ad_library_url && (
                    <a className="cc-ads" href={lead.ad_library_url} target="_blank" rel="noreferrer">
                      See their ads <span aria-hidden="true">↗</span>
                    </a>
                  )}
                </div>
                {phone && theirClock?.afterHours && (
                  <p className="sofar pl-late" role="note">
                    It is {theirClock.time} {theirClock.abbr} for them. Calls only go out from {CALL_FROM} AM to {CALL_UNTIL - 12} PM where the business is, so the Call button
                    comes back at {CALL_FROM} AM their time. {theirClock.why}
                  </p>
                )}
                {top.call_back_at && (
                  <p className="sofar">
                    Call back set for {callBackWords(top.call_back_at)}
                    {top.call_back_by ? (
                      <>
                        {' '}
                        by <Who name={top.call_back_by} />
                      </>
                    ) : null}
                    .
                  </p>
                )}
                {changing && <p className="notice">One of their flyers is being changed right now. Its pay link can be made once it is done.</p>}
                <PriorityOutcome
                  key={`o${lead.id}`}
                  zone={theirClock?.zone || null}
                  remind={{ phone: remindPhone ? showPhone(remindPhone) : '', on: remindersOn() }}
                  outcome={{
                    leadId: Number(lead.id),
                    flows: phone ? FLOWS : [],
                    closing: CLOSING.map(button),
                    buy: {},
                    ask: { email: lead.email || '', business: lead.business, subject: filledEmails(lead, code, me.name || '', scripts)[0].subject },
                    firstDay: today(),
                    lastDay: lastFollowDay(today()),
                    extra: { from: 'messages' },
                  }}
                  buy={{
                    leadId: Number(lead.id),
                    business: lead.business,
                    phone: lead.phone || '',
                    email,
                    service: lead.trade || '',
                    code,
                    packages: [...CALL_PACKAGES].sort((a, b) => a.qty - b.qty).map((p) => ({ id: p.id, name: p.name, price: p.price, qty: p.qty })),
                    samples,
                    picked: samples.length ? guessPick(msgs) : null,
                    owner,
                  }}
                />
                <MissedByBot key={`m${lead.id}`} leadId={Number(lead.id)} />
              </article>
              {rest.length > 0 && (
                <>
                  <h3 className="sub">Up next</h3>
                  <ul className="list pl-next">
                    {rest.map((/** @type {any} */ l) => (
                      <li key={l.id}>
                        <Link prefetch={false} href={`/priority?l=${l.ref}`}>
                          <span className="list-main">
                            <b>{l.business}</b>
                            <small>{[l.trade, l.city].filter(Boolean).join(', ')}</small>
                          </span>
                          <span className="list-side">
                            {callBackDue(l, now) && (
                              <span className={`pill pl-due${callBackOverdue(l, now) ? ' overdue' : ''}`}>{callBackOverdue(l, now) ? 'Overdue' : 'Call back now'}</span>
                            )}
                            <span className="tag hot-chip">
                              {texts(l.replies)} · {when(/** @type {any} */ (l.replied_at))}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {later.length > 0 && (
                <>
                  <h3 className="sub">Call backs set</h3>
                  <ul className="list pl-later">
                    {later.map((/** @type {any} */ l) => (
                      <li key={l.id}>
                        <Link prefetch={false} href={`/leads/${l.ref}`}>
                          <span className="list-main">
                            <b>{l.business}</b>
                            <small>{l.call_back_by ? `Set by ${l.call_back_by}` : ''}</small>
                          </span>
                          <span className="list-side">
                            <span className="pill">{callBackWords(/** @type {any} */ (l.call_back_at))}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {/* Middle: this lead's text conversation, and no other lead's. */}
            <section className="pl-mid pane inbox-thread" aria-label={`Texts with ${lead.business}`}>
              <div className="pane-head">
                <h2>Texts with {lead.business}</h2>
                <Link prefetch={false} className="btn small" href={`/texts?c=${phone}`}>
                  Open in Messages
                </Link>
              </div>
              {sampleCount > 0 && <ResendSamples key={`r${lead.id}`} leadId={Number(lead.id)} count={Number(sampleCount)} />}
              <div className="thread">
                {!msgs.length && <p className="none">No texts with this number.</p>}
                {msgs.map((/** @type {any} */ m) => {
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
                        <div>
                          {m.media.map((/** @type {string} */ token) => (
                            <a key={token} href={`/api/pictures/${token}`} target="_blank" rel="noreferrer">
                              <img className="bubble-pic" src={`/api/pictures/${token}`} alt="Picture they texted" />
                            </a>
                          ))}
                          {(m.pictures || []).map((/** @type {string} */ url) =>
                            /\.mp3$/.test(url) ? (
                              <audio key={url} src={url} controls preload="none" aria-label="Voice message sent with this text" />
                            ) : /\.mp4$|\/api\/sample\//.test(url) ? (
                              <video key={url} className="bubble-pic ours" src={url} controls muted loop playsInline preload="metadata" />
                            ) : (
                              <a key={url} href={url} target="_blank" rel="noreferrer">
                                <img className="bubble-pic ours" src={url} alt="Picture sent with this text" />
                              </a>
                            ),
                          )}
                          {m.body && <p className="bubble-text">{m.body}</p>}
                          <small>
                            {m.direction === 'out' && <b className={/^Bot/.test(m.sent_by || '') ? 'by bot' : 'by'}>{m.sent_by ? <Who name={m.sent_by} /> : 'You'}</b>}
                            {m.direction === 'out' ? ' · ' : ''}
                            {clock(m.created_at)}
                            {m.from_phone && <> · from {pretty(m.from_phone)}</>}
                            {deliveryLabel(m) && <> · {deliveryLabel(m)?.text}</>}
                          </small>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <ScrollEnd count={msgs.length} />
              </div>
            </section>

            {/* Right: the details, with the timeline first. */}
            <aside className="pl-right pane inbox-info" aria-label="Details">
              <div className="pane-head">
                <h3>Details</h3>
              </div>
              <div className="info">
                <dl>
                  <dt>Phone</dt>
                  <dd>{lead.phone || 'None'}</dd>
                  <dt>Email</dt>
                  <dd>{email || 'Not given yet'}</dd>
                  <dt>Status</dt>
                  <dd>{/** @type {Record<string, string>} */ (STATUSES)[lead.status] || lead.status}</dd>
                  <dt>Bot</dt>
                  <dd>
                    {mode === 'off'
                      ? 'Off'
                      : tags.includes(PAUSED_TAG)
                        ? 'Paused so you can call'
                        : lead.bot_hold
                          ? 'Waiting for a person'
                          : mode === 'on'
                            ? 'Answering by itself'
                            : 'Writing drafts'}
                  </dd>
                  {lead.owner && (
                    <>
                      <dt>Lead of</dt>
                      <dd>
                        <Who name={lead.owner} />
                      </dd>
                    </>
                  )}
                  {lead.next_follow_up && (
                    <>
                      <dt>Follow up</dt>
                      <dd>{fmtDate(lead.next_follow_up)}</dd>
                    </>
                  )}
                </dl>
                <h4>Tags</h4>
                <TagsBox leadId={lead.id} tags={tags} />
                {notes.length > 0 && (
                  <>
                    <h4>Latest notes</h4>
                    <ul className="notes">
                      {notes.map((/** @type {any} */ n, /** @type {number} */ i) => (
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
                <div className="pl-timeline">
                  <Timeline events={[...events].reverse()} newestFirst />
                </div>
                <Link prefetch={false} className="btn full" href={`/leads/${lead.ref}`}>
                  Open the full lead
                </Link>
              </div>
            </aside>
          </div>
        )}
      </main>
      <Undo />
    </>
  );
}
