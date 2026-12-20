import Link from 'next/link';
import Nav from '@/components/Nav';
import BotModeButtons from '@/components/BotModeButtons';
import TestNumbers from '@/components/TestNumbers';
import { approveDraft, releaseHold, runBotNow, setBotMode } from '@/lib/actions';
import { isOwner, isPartner, requireAuth } from '@/lib/auth';
import { paused } from '@/lib/settings';
import { partnerPauseAction } from '@/lib/settingsActions';
import { seenLevel, salesAway } from '@/lib/access';
import { botMode, botTables, kickOn, kindLabel, MODES, textingHours } from '@/lib/bot';
import { tagOrders } from '@/lib/daily';
import { NEEDS_PERSON, notCaredFor, TAGS, tagLabel } from '@/lib/tags';
import { tenDigits } from '@/lib/twilio';
import { testPhones } from '@/lib/testNumbers';
import { fmtTime, sql } from '@/lib/db';
import { twilioOn } from '@/lib/twilio';
import { logged } from '@/lib/log';
import { lockedSql } from '@/lib/closer';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bot and Needs you' };

const EXPLAIN = {
  off: 'The bot does nothing. You text by hand.',
  drafts: 'The bot writes each text and waits. Nothing is sent until you press Send.',
  on: 'The bot sends its texts by itself and hands a lead to you when it should not answer. Replies go out at any hour; first texts and nudges only 8 AM to 8 PM.',
};

export default async function Bot() {
  const me = await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  await botTables();
  const mode = await botMode();
  const owner = await isOwner();
  // A partner's emergency stop (lib/partner.js): Pause everything, never Resume. The owner has both on Settings.
  const partner = !owner && !me.viewing && (await isPartner());
  // Salespeople do not start bot runs, give leads back to the bot or send its drafts (Thomas, 2026-12-11).
  const sales = (await seenLevel()) === 'sales';
  const stopped = partner ? await paused().catch(logged('bot page: paused()', false)) : false;
  const tests = owner ? await testPhones() : [];
  // A partner does not see the owner's own "I know them" leads (lib/closer.js).
  const hide = (await seenLevel()) === 'owner' ? sql`` : sql`and not ${lockedSql()}`;
  const drafts = await sql`
    select d.id, d.kind, d.body, d.status, d.created_at, l.id as lead_id, l.ref, l.business,
           (select t.body from texts t where t.id = d.reply_to) as answers,
           (select t.direction from texts t where t.id = d.reply_to) as answers_dir
    from bot_drafts d join leads l on l.id = d.lead_id
    where d.status in ('draft', 'queued') ${hide} order by d.id`;
  await tagOrders().catch(logged('bot page: tagOrders()', 0));
  const held = await sql`
    select l.id, l.ref, l.business, l.phone, l.bot_hold, array_agg(g.tag order by g.created_at) as tags
    from lead_tags g join leads l on l.id = g.lead_id
    where g.tag in ${sql(NEEDS_PERSON)} and ${notCaredFor()} ${hide} group by l.id order by max(g.created_at) desc limit 100`;
  const [funnel] = await sql`select
    count(*) filter (where event = 'reached')::int as reached,
    count(*) filter (where event = 'responded')::int as responded,
    count(*) filter (where event = 'ordered')::int as ordered
    from funnel_events where at > now() - interval '30 days'`;
  const tagCounts = new Map((await sql`select tag, count(*)::int as n from lead_tags group by tag`).map((r) => [r.tag, r.n]));
  const [{ n: waiting }] = await sql`
    select count(*)::int as n from leads l where l.text_ok and l.status <> 'do_not_call' and l.bot_hold is null
      and not exists (select 1 from texts t where t.lead_id = l.id)
      and not exists (select 1 from bot_drafts d where d.lead_id = l.id)`;
  const [{ n: sentToday }] = await sql`select count(*)::int as n from bot_drafts where status = 'sent' and sent_at > now() - interval '24 hours'`;

  return (
    <>
      <Nav current="bot" />
      <main id="main" tabIndex={-1}>
        <h1>Texting bot</h1>
        <p className="muted">
          The bot works only on leads tagged <b>OK to text</b> (they said yes on a call). It first sends one text, "Hey is this [business] or the owner of [business]?", and writes
          nothing else until they answer it, apart from the nudges. Their answer gets the examples and the promo code. Then it answers their replies. When they go quiet it nudges
          after 23 hours and once more 3 days later, in fixed wording; any text from them starts that over.
        </p>

        {partner && (
          <section className="card partner-pause">
            <p className="goal-kicker">Partner</p>
            <h3>{stopped ? 'Everything is paused' : 'Emergency stop'}</h3>
            {stopped ? (
              <p className="muted">No texts, orders, payment pages or scheduled runs go out. Only the owner can turn it back on, from Settings.</p>
            ) : (
              <>
                <p className="muted">
                  If something is going wrong (the bot is texting the wrong people, flyers come out broken), press this. Every text, order, payment page and scheduled run stops at
                  once. Only the owner can turn it back on, and the owner sees that you pressed it.
                </p>
                <form action={partnerPauseAction}>
                  <button className="btn danger">Pause everything</button>
                </form>
              </>
            )}
          </section>
        )}

        <section className="card">
          <h3>The bot is: {MODES[mode]}</h3>
          <p className="muted">{EXPLAIN[mode]}</p>
          <BotModeButtons mode={mode} modes={MODES} onWords={EXPLAIN.on} action={setBotMode} />
          {!twilioOn() && (
            <p className="notice">
              Texting is not set up yet, so nothing can be sent.
              {owner ? (
                <>
                  {' '}
                  See{' '}
                  <Link prefetch={false} href="/settings">
                    Settings
                  </Link>{' '}
                  for what to set up.
                </>
              ) : (
                ' The owner has been told on the status page.'
              )}
            </p>
          )}
          {mode !== 'off' && !kickOn() && (
            <p className="notice">
              The bot checks for work once an hour.
              {owner && (
                <>
                  {' '}
                  To have it answer within a couple of minutes, see{' '}
                  <Link prefetch={false} href="/settings">
                    Settings
                  </Link>
                  .
                </>
              )}
            </p>
          )}
          {mode === 'on' && !textingHours() && <p className="notice">It is outside 8 AM to 8 PM, so first texts and nudges wait until morning. Replies still go out.</p>}
          {mode !== 'off' && (
            <form action={runBotNow} className="row quiet">
              <span className="muted">
                {waiting} lead{waiting === 1 ? '' : 's'} waiting for a first text · {sentToday} sent in the last day
              </span>
              {kickOn() && !sales && <button className="link">Check for work now</button>}
            </form>
          )}
          {owner && <TestNumbers phones={tests} />}
        </section>

        <section className="card">
          <h3>Last 30 days</h3>
          <div className="tiles">
            <div>
              <b>{funnel.reached}</b>
              <span>leads texted</span>
            </div>
            <div>
              <b>{funnel.responded}</b>
              <span>replied</span>
            </div>
            <div>
              <b>{funnel.ordered}</b>
              <span>ordered</span>
            </div>
          </div>
          <p className="muted">
            <Link prefetch={false} href="/bot/report">
              Open the daily report and safety checks
            </Link>
          </p>
        </section>

        <h3 className="sub">Needs you ({held.length})</h3>
        {!held.length && <p className="empty">Nothing. When someone asks for a call, a refund or anything the bot should not answer, they show up here.</p>}
        {held.length > 0 && (
          <ul className="list">
            {held.map((l) => (
              <li key={l.id}>
                <div className="list-row">
                  <span className="list-main">
                    <Link prefetch={false} href={tenDigits(l.phone) ? `/texts?c=${tenDigits(l.phone)}` : `/leads/${l.ref}`}>
                      <b>{l.business}</b>
                    </Link>
                    <small>
                      {l.tags.map(tagLabel).join(', ')}
                      {l.bot_hold ? `: ${l.bot_hold}` : ''}
                    </small>
                  </span>
                  {l.tags.includes('ai-needs-human') && !sales && (
                    <form action={releaseHold} className="list-side">
                      <input type="hidden" name="lead_id" value={l.id} />
                      <button className="btn">Give back to bot</button>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        <h3 className="sub">
          {mode === 'on' ? 'Waiting to send' : 'Drafts waiting for you'} ({drafts.length})
        </h3>
        {!drafts.length && <p className="empty">No drafts. They appear here a minute or two after a lead replies or is imported.</p>}
        {sales && drafts.length > 0 && <p className="muted">The owner or a partner sends or dismisses the bot&apos;s drafts.</p>}
        {(sales ? [] : drafts).map((d) => (
          <form key={d.id} action={approveDraft} className="card draft">
            <input type="hidden" name="draft_id" value={d.id} />
            <div className="lead-head">
              <b>
                <Link prefetch={false} href={`/leads/${d.ref}`}>
                  {d.business}
                </Link>
              </b>
              <span className="muted">
                {kindLabel(d.kind)} · written {fmtTime(d.created_at)}
              </span>
            </div>
            {d.answers && (
              <div className={`bubble ${d.answers_dir === 'out' ? 'out' : 'in'}`}>
                <p>{d.answers}</p>
                {/* A nudge follows up our own last text, which got no answer. */}
                <span>{d.answers_dir === 'out' ? 'Our last text, no answer yet' : 'Them'}</span>
              </div>
            )}
            <textarea name="body" rows={3} defaultValue={d.body} />
            <div className="row">
              <button className="btn primary" name="do" value="send">
                Send
              </button>
              <button className="btn" name="do" value="dismiss">
                Dismiss
              </button>
            </div>
          </form>
        ))}

        <h3 className="sub">Tags the bot uses</h3>
        <p className="muted">The bot adds these tags as it works. You can add or remove any of them on a lead (inbox, Details), and removing one undoes what it stands for.</p>
        <ul className="list taglist">
          {Object.entries(TAGS).map(([tag, t]) => (
            <li key={tag}>
              <div className="list-row">
                <span className="list-main">
                  <span>
                    <Link prefetch={false} href={`/texts?tag=${tag}`} className={`tag ${t.tone}`}>
                      {t.label}
                    </Link>{' '}
                    <small className="muted">
                      {tagCounts.get(tag) || 0} lead{tagCounts.get(tag) === 1 ? '' : 's'}
                    </small>
                  </span>
                  <small>{t.what}</small>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
