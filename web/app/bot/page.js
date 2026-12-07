import Link from 'next/link';
import Nav from '@/components/Nav';
import { approveDraft, releaseHold, runBotNow, setBotMode } from '@/lib/actions';
import { requireAuth } from '@/lib/auth';
import { botMode, botTables, kickOn, MODES, textingHours } from '@/lib/bot';
import { fmtTime, sql } from '@/lib/db';
import { twilioOn } from '@/lib/twilio';

export const dynamic = 'force-dynamic';

const EXPLAIN = {
  off: 'The bot does nothing. You text by hand.',
  drafts: 'The bot writes each text and waits. Nothing is sent until you press Send.',
  on: 'The bot sends its texts by itself, 8 AM to 8 PM, and hands a lead to you when it should not answer.',
};

export default async function Bot() {
  await requireAuth();
  await botTables();
  const mode = await botMode();
  const drafts = await sql`
    select d.id, d.kind, d.body, d.status, d.created_at, l.id as lead_id, l.business,
           (select t.body from texts t where t.id = d.reply_to) as answers
    from bot_drafts d join leads l on l.id = d.lead_id
    where d.status in ('draft', 'queued') order by d.id`;
  const held = await sql`select id, business, bot_hold from leads where bot_hold is not null order by updated_at desc limit 100`;
  const [{ n: waiting }] = await sql`
    select count(*)::int as n from leads l where l.text_ok and l.status <> 'do_not_call' and l.bot_hold is null
      and not exists (select 1 from texts t where t.lead_id = l.id)
      and not exists (select 1 from bot_drafts d where d.lead_id = l.id)`;
  const [{ n: sentToday }] = await sql`select count(*)::int as n from bot_drafts where status = 'sent' and sent_at > now() - interval '24 hours'`;

  return (
    <>
      <Nav current="bot" />
      <main>
        <h1>Texting bot</h1>
        <p className="muted">The bot texts leads marked OK to text and answers their replies. It never texts anyone else first.</p>

        <section className="card">
          <h3>The bot is: {MODES[mode]}</h3>
          <p className="muted">{EXPLAIN[mode]}</p>
          <form action={setBotMode} className="buttons modes">
            {Object.entries(MODES).map(([key, label]) => (
              <button key={key} name="mode" value={key} className={`btn choice${mode === key ? ' primary' : ''}`}>{label}</button>
            ))}
          </form>
          {!twilioOn() && <p className="notice">Texting is not set up (the Twilio settings are missing), so nothing can be sent.</p>}
          {mode !== 'off' && !kickOn() && (
            <p className="notice">The bot checks for work once an hour. To have it answer within a couple of minutes, add GITHUB_REPO and GITHUB_DISPATCH_TOKEN to this app's settings in Vercel.</p>
          )}
          {mode === 'on' && !textingHours() && <p className="notice">It is outside 8 AM to 8 PM, so texts wait until morning.</p>}
          {mode !== 'off' && (
            <form action={runBotNow} className="row quiet">
              <span className="muted">{waiting} lead{waiting === 1 ? '' : 's'} waiting for a first text · {sentToday} sent in the last day</span>
              {kickOn() && <button className="link">Check for work now</button>}
            </form>
          )}
        </section>

        <h3 className="sub">Needs you ({held.length})</h3>
        {!held.length && <p className="empty">Nothing. When someone asks for a call, a refund or anything the bot should not answer, they show up here.</p>}
        {held.length > 0 && (
          <ul className="list">
            {held.map((l) => (
              <li key={l.id}>
                <div className="list-row">
                  <span className="list-main"><Link href={`/leads/${l.id}`}><b>{l.business}</b></Link><small>Bot stopped: {l.bot_hold}</small></span>
                  <form action={releaseHold} className="list-side">
                    <input type="hidden" name="lead_id" value={l.id} />
                    <button className="btn">Give back to bot</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}

        <h3 className="sub">{mode === 'on' ? 'Waiting to send' : 'Drafts waiting for you'} ({drafts.length})</h3>
        {!drafts.length && <p className="empty">No drafts. They appear here a minute or two after a lead replies or is imported.</p>}
        {drafts.map((d) => (
          <form key={d.id} action={approveDraft} className="card draft">
            <input type="hidden" name="draft_id" value={d.id} />
            <div className="lead-head">
              <b><Link href={`/leads/${d.lead_id}`}>{d.business}</Link></b>
              <span className="muted">{d.kind === 'opener' ? 'First text' : 'Reply'} · written {fmtTime(d.created_at)}</span>
            </div>
            {d.answers && <div className="bubble in"><p>{d.answers}</p><span>Them</span></div>}
            <textarea name="body" rows={3} defaultValue={d.body} />
            <div className="row">
              <button className="btn primary" name="do" value="send">Send</button>
              <button className="btn" name="do" value="dismiss">Dismiss</button>
            </div>
          </form>
        ))}
      </main>
    </>
  );
}
