import Link from 'next/link';
import EditDetails from '@/components/EditDetails';
import EmailBox from '@/components/EmailBox';
import Nav from '@/components/Nav';
import { mayCallAfterHours, requireAuth, who } from '@/lib/auth';
import { afterHoursFor } from '@/lib/leadTime';
import { botMode, botTables } from '@/lib/bot';
import { approveEmailDraft } from '@/lib/actions';
import { leadCols, sql, TZ, today } from '@/lib/db';
import { cleanEmail, filledEmails } from '@/lib/emailWords';
import { emailTemplates } from '@/lib/emailScripts';
import { cannotEmail } from '@/lib/emails';
import { STATUSES } from '@/lib/outcomes';
import { codeOf } from '@/lib/people';
import Who from '@/components/Who';
import { seenLevel } from '@/lib/access';
import { lockedSql } from '@/lib/closer';
import { needsYouRefusal } from '@/lib/accessRules';
import { tagsOf } from '@/lib/tags';
import TypeSearch from '@/components/TypeSearch';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Emails' };

const initials = (/** @type {unknown} */ name) =>
  String(name || '?')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '@';
const hue = (/** @type {unknown} */ s) => [...String(s)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
const Avatar = (/** @type {{ name: string, id: unknown }} */ { name, id }) => (
  <span className="avatar" style={/** @type {import('react').CSSProperties} */ ({ '--h': hue(id) })}>
    {initials(name)}
  </span>
);
const day = (/** @type {string | Date} */ d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const clock = (/** @type {string | Date} */ d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const dayLabel = (/** @type {string} */ d) =>
  d === today() ? 'Today' : d === today(-1) ? 'Yesterday' : new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const when = (/** @type {string | Date} */ d) => (day(d) === today() ? clock(d) : dayLabel(day(d)));

// The Emails box: every business that asked on a call to be emailed (tag email-requested) or was
// emailed from here, on the left; the emails sent to the open one in the middle, with the box to
// send the next; its details on the right. Laid out like the texting inbox (/texts).
/** @param {{ searchParams: Promise<Record<string, string>> }} props */
export default async function EmailsPage({ searchParams }) {
  const viewer = await requireAuth();
  // A salesperson emails by hand only their own lead once the bot hands it to a person, and does not
  // use the bot's drafts or edit leads (Thomas, 2026-12-11; lib/accessRules.js).
  const level = await seenLevel();
  const sales = level === 'sales';
  // Before 8 AM or after 8 PM where the business is, a salesperson's phone link is plain text (lib/leadTime.js).
  const mayLate = await mayCallAfterHours().catch(() => false);
  await botTables();
  const sp = await searchParams;
  const q = String(sp.q || '')
    .trim()
    .slice(0, 60)
    .toLowerCase();
  // A salesperson sees only their own leads' emails (Thomas, 2026-12-11).
  const mine = sales ? viewer.name : '';
  // The owner's own "I know them" leads are his alone (lib/closer.js).
  const ownSql = sql`${mine ? sql`and lower(trim(l.owner)) = lower(trim(${mine}))` : sql``} ${level === 'owner' ? sql`` : sql`and not ${lockedSql()}`}`;
  // ?l= holds the lead's long random id (leads.ref), never its row number (Thomas, 2026-12-18: not countable).
  const wanted = /^[0-9a-f]{32}$/.test(String(sp.l || '')) ? String(sp.l) : '';
  const [allowed] = wanted ? await sql`select l.id, l.ref from leads l where l.ref = ${wanted} ${ownSql}` : [];
  const open = allowed ? Number(allowed.id) : 0;
  const openRef = allowed ? String(allowed.ref) : '';
  // Opening a conversation marks their replies as read.
  if (open) await sql`update emails set seen = true where lead_id = ${open} and direction = 'in' and not seen`;
  const all = await sql`
    select l.id, l.ref, l.business, l.email, l.status,
           e.subject, e.status as mail_status, e.delivery, e.created_at as last_at,
           e.direction,
           (select count(*)::int from emails x where x.lead_id = l.id and x.direction = 'out' and x.status = 'sent') as sent,
           (select count(*)::int from emails x where x.lead_id = l.id and x.direction = 'in' and not x.seen) as unread,
           (select o.reason from email_optouts o where o.address = lower(coalesce(l.email, ''))) as opted_out,
           coalesce((select g.created_at from lead_tags g where g.lead_id = l.id and g.tag = 'email-requested'), l.updated_at) as asked_at
    from leads l
    left join lateral (select subject, status, delivery, direction, created_at from emails x where x.lead_id = l.id and x.status in ('sent', 'failed', 'received')
                       order by created_at desc, id desc limit 1) e on true
    where (exists (select 1 from lead_tags g where g.lead_id = l.id and g.tag = 'email-requested')
       or exists (select 1 from emails x where x.lead_id = l.id)) ${ownSql}`;
  for (const r of all) r.at = r.last_at || r.asked_at;
  all.sort((/** @type {any} */ a, /** @type {any} */ b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const rows = all.filter((/** @type {any} */ r) => !q || `${r.business} ${r.email || ''} ${r.subject || ''}`.toLowerCase().includes(q));
  const href = (/** @type {Record<string, string>} */ over) => {
    const p = new URLSearchParams({ ...(q && { q }), ...(openRef && { l: openRef }), ...over });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return `/emails${p.size ? `?${p}` : ''}`;
  };
  const [lead] = open ? await sql`select ${sql.unsafe(await leadCols())} from leads l where l.id = ${open}` : [];
  const mails = lead
    ? await sql`select id, address, direction, subject, body, sent_by, status, delivery, error, created_at from emails
        where lead_id = ${lead.id} and status in ('sent', 'failed', 'received') order by created_at, id`
    : [];
  // The bot's answer waiting for a person (Bot page set to Drafts, or it could not be sent by itself).
  const [draft] = lead
    ? await sql`select id, subject, body, error, kind from emails where lead_id = ${lead.id} and direction = 'out' and status = 'draft' order by id desc limit 1`
    : [];
  const mode = await botMode();
  const blocked = lead ? await cannotEmail(lead) : '';
  const emailNo = lead && sales ? needsYouRefusal({ level, me: viewer.name, lead, tags: await tagsOf(lead.id) }, 'email') : '';
  const me = await who();
  const templates = lead ? filledEmails(lead, await codeOf(me), me, await emailTemplates()) : [];
  const address = cleanEmail(lead?.email);

  return (
    <>
      <Nav current="emails" wide />
      <main id="main" tabIndex={-1} className={`inbox emails${lead ? ' has-open' : ''}`}>
        <aside className="pane inbox-list">
          <div className="pane-head">
            <h1>Emails</h1>
          </div>
          <form className="inbox-search">
            <input name="q" type="search" defaultValue={q} placeholder="Search name, email or subject" aria-label="Search emails" />
            <TypeSearch />
          </form>
          <ul className="convos">
            {!rows.length && (
              <li className="none">
                {all.length ? 'Nothing here.' : 'No emails yet. When someone on a call asks you to email them, tap "Requested an email" and they show up here.'}
              </li>
            )}
            {rows.map((/** @type {any} */ r) => (
              <li key={r.id}>
                <Link prefetch={false} href={href({ l: String(r.ref) })} className={`convo${r.id === lead?.id ? ' on' : ''}${r.unread ? ' unread' : ''}`}>
                  <Avatar name={r.business} id={r.email || r.id} />
                  <span className="convo-main">
                    <span className="convo-top">
                      <b>{r.business}</b>
                      <small>{when(r.at)}</small>
                    </span>
                    <span className="convo-sub">
                      <small>
                        {r.subject
                          ? `${r.direction === 'in' ? 'Them: ' : r.mail_status === 'failed' ? 'Not sent: ' : r.delivery === 'bounced' ? 'Bounced: ' : 'You: '}${r.subject}`
                          : r.email
                            ? `Waiting for your first email to ${r.email}`
                            : 'No email address yet'}
                      </small>
                      {r.unread > 0 && <span className="badge">{r.unread}</span>}
                      {!r.sent && <span className="tag warn">To email</span>}
                      {r.opted_out && (
                        <span className={`tag${r.opted_out === 'unsubscribed' ? '' : ' bad'}`}>
                          {r.opted_out === 'bounced' ? 'Bounced' : r.opted_out === 'complained' ? 'Marked spam' : 'Unsubscribed'}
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
          {!lead && <div className="none big">Pick a business on the left.</div>}
          {lead && (
            <>
              <div className="pane-head">
                <Link prefetch={false} href={href({ l: '' })} className="back" aria-label="Back to the list">
                  ‹
                </Link>
                <Avatar name={lead.business} id={lead.email || lead.id} />
                <h2>{lead.business}</h2>
                <Link prefetch={false} className="btn details-link" href={`/leads/${lead.ref}`}>
                  Details
                </Link>
              </div>
              <div className="thread newest-bottom">
                {!mails.length && <p className="none">No emails sent yet. Write the first one below.</p>}
                {[...mails].reverse().map((/** @type {any} */ m, /** @type {number} */ back) => {
                  const bot = /^Bot/.test(m.sent_by || '');
                  const who = m.direction === 'in' ? 'Them' : bot ? 'Bot' : m.sent_by || 'You';
                  const text = String(m.body || '').replace(/\n+--\nWright AI Solutions,[\s\S]*$/, '');
                  return (
                    // The newest is open; older ones fold to one line each, so the whole thread fits.
                    <details key={m.id} className={`mail ${m.direction === 'in' ? 'in' : 'out'}${bot ? ' bot' : ''}`} open={back < 1}>
                      <summary>
                        <b className="who">{m.direction === 'out' && !bot && m.sent_by ? <Who name={m.sent_by} /> : who}</b>
                        <span className="peek">{text.replace(/\s+/g, ' ').slice(0, 140)}</span>
                        <small>
                          {when(m.created_at)} {day(m.created_at) === today() ? '' : clock(m.created_at)}
                        </small>
                      </summary>
                      <p className="mail-subject">{m.subject}</p>
                      <p className="mail-text">{text}</p>
                      <small className="mail-foot">
                        {m.direction === 'in' ? <>From {m.address}</> : <>To {m.address}</>}
                        {m.status === 'failed' && (
                          <>
                            {' '}
                            · <span className="delivery bad">Not sent: {m.error}</span>
                          </>
                        )}
                        {m.status === 'sent' && m.delivery === 'delivered' && (
                          <>
                            {' '}
                            · <span className="delivery ok">Delivered</span>
                          </>
                        )}
                        {m.status === 'sent' && (m.delivery === 'bounced' || m.delivery === 'complained') && (
                          <>
                            {' '}
                            · <span className="delivery bad">{m.delivery === 'bounced' ? `Bounced: ${m.error || 'the address does not exist'}` : 'They marked it as spam'}</span>
                          </>
                        )}
                      </small>
                    </details>
                  );
                })}
              </div>
              <div className="composer">
                {!blocked && draft && !sales && (
                  <form action={approveEmailDraft} className="botdraft">
                    <input type="hidden" name="draft_id" value={draft.id} />
                    <input type="hidden" name="lead_id" value={lead.id} />
                    <span className="group-title">
                      {draft.kind === 'nudge1'
                        ? 'The bot wrote this nudge: no answer to our last email for 23 hours. Edit it if you like.'
                        : draft.kind === 'nudge2'
                          ? 'The bot wrote this last nudge: no answer for 3 days after the first. Edit it if you like.'
                          : 'The bot wrote this answer. Edit it if you like.'}
                      {draft.error ? ` Last try: ${draft.error}` : ''}
                    </span>
                    <input name="subject" defaultValue={draft.subject} maxLength={200} aria-label="Subject" />
                    <textarea name="body" rows={5} defaultValue={draft.body} aria-label="The bot's email" />
                    <div className="row">
                      <button className="btn primary" name="do" value="send">
                        Send the bot&apos;s email
                      </button>
                      <button className="btn" name="do" value="dismiss">
                        Dismiss
                      </button>
                    </div>
                  </form>
                )}
                {blocked ? (
                  <p className="notice">{blocked}</p>
                ) : emailNo ? (
                  <p className="muted">{emailNo}</p>
                ) : (
                  // Folded until needed, so the thread above gets the room. Open when nothing was sent yet.
                  <details className="compose" open={!mails.some((/** @type {any} */ m) => m.direction === 'out')}>
                    <summary className="btn">Write an email</summary>
                    <EmailBox key={lead.id} leadId={lead.id} address={address} templates={templates} />
                  </details>
                )}
              </div>
            </>
          )}
        </section>

        <aside className="pane inbox-info">
          {lead && (
            <>
              <div className="pane-head">
                <h3>Details</h3>
              </div>
              <div className="info">
                <div className="info-top">
                  <Avatar name={lead.business} id={lead.email || lead.id} />
                  <div>
                    <b>{lead.business}</b>
                    <small>{[lead.trade, lead.city].filter(Boolean).join(' · ') || 'Local business'}</small>
                  </div>
                </div>
                <div className="tags">
                  <span className={`pill s-${lead.status}`}>{STATUSES[/** @type {keyof typeof STATUSES} */ (lead.status)] || lead.status}</span>
                </div>
                <dl>
                  <dt>Email</dt>
                  <dd>{lead.email || (sales ? 'None yet' : 'None yet: add it with Edit details')}</dd>
                  {lead.phone && (
                    <>
                      <dt>Phone</dt>
                      <dd>{afterHoursFor(lead.phone) && !mayLate ? lead.phone : <a href={`tel:+1${lead.phone.replace(/\D/g, '')}`}>{lead.phone}</a>}</dd>
                    </>
                  )}
                  <dt>Bot</dt>
                  <dd>{mode === 'off' ? 'Off' : lead.bot_hold ? 'Waiting for you' : mode === 'on' ? 'Answering replies by itself' : 'Writing drafts for you'}</dd>
                  <dt>Replies</dt>
                  <dd>{process.env.EMAIL_REPLY_TO ? `Come to ${process.env.EMAIL_REPLY_TO}` : 'Go to the sending address'}</dd>
                </dl>
                {!sales && <EditDetails key={`e${lead.id}`} lead={lead} />}
                <Link prefetch={false} className="btn full" href={`/leads/${lead.ref}`}>
                  Open the full lead
                </Link>
              </div>
            </>
          )}
        </aside>
      </main>
    </>
  );
}
