import Link from 'next/link';
import { partnerAway, salesAway, seenLevel } from '@/lib/access';
import SpanishMark from './SpanishMark';
import SourceTag from './SourceTag';
import { ViewTransition } from 'react';
import CountUp from './CountUp';
import HowSteps from './HowSteps';
import { callsToday, goalOf } from '@/lib/goal';
import { mayCallAfterHours, requireAuth, seenAs, who } from '@/lib/auth';
import { AFTER_HOURS_LABEL, callableFirst, leadClock } from '@/lib/leadTime';
import LeadTime from './LeadTime';
import { TZ, fmtDate, leadCols, safe, sql, today } from '@/lib/db';
import { dncDueSql, dncTable, listedSql } from '@/lib/dnc';
import { cantTextSql, textableSql, uncheckedSql } from '@/lib/lineCheck';
import { OPEN, STATUSES } from '@/lib/outcomes';
import LeadCard from './LeadCard';
import Nav from './Nav';
import Undo from './Undo';
import { logged } from '@/lib/log';
import { heldBy, holdFirst } from '@/lib/holds';
import KeepHold from './KeepHold';
import { knownSql, lockedSql } from '@/lib/closer';
import { goingBackSoon, ownedByOtherSql, releaseStale, RELEASE_DAYS } from '@/lib/ownership';
import Who from '@/components/Who';

const isCallKind = (/** @type {string} */ kind) => kind === 'call';

// Follow-ups that are due come first, then new leads: Arizona numbers, then the laziest ads.
export default async function Queue({ kind }) {
  await requireAuth();
  // No phone is the owner's and partners' (Thomas, 2026-12-11).
  if (!isCallKind(kind)) await salesAway();
  await partnerAway(); // the cold-call queue is not a partner's job (Thomas, 2026-12-31)
  const sales = (await seenLevel()) === 'sales'; // Do Not Call is the owner's and partners' page
  const t = today();
  await dncTable().catch(logged('Queue: dncTable()', {}));
  // A number on the Do Not Call Registry never enters the call queue (it is on the Do Not Call
  // page instead). A number that still needs its check stays, marked, with its Call button hidden.
  // A number outside our area codes is called like any other, with a note (lib/areas.js).
  // Leads another caller has open right now go to the end (lib/holds.js), and a lead someone else
  // owns (their callbacks and follow-ups) is never in your queue, the owner's included (lib/ownership.js).
  // While the owner views as someone, the list is worked out for that person (who they would be
  // given, what is taken from them) and nothing is held: only a real caller holds a lead.
  const me = await who();
  const seen = await seenAs();
  const viewing = Boolean(seen && seen !== me);
  const as = viewing ? seen : me;
  if (isCallKind(kind)) await releaseStale().catch(logged('Queue: releaseStale()', 0));
  // The owner's own "I know them" leads never reach anyone else's queue, even back in the pool (lib/closer.js).
  const mine = (await seenLevel()) === 'owner' ? sql`` : sql`and not ${lockedSql()}`;
  // Only numbers confirmed to get texts are in the queue: calls are only to ask to text (Thomas,
  // 2026-12-12 and 12-14). One texts can't reach is on the Can't text tab (app/cant-text); one not
  // line-checked yet waits until the check runs (lib/refill.js).
  const held = isCallKind(kind) ? sql`and not ${listedSql()} and ${textableSql()} and not ${ownedByOtherSql(as)} and not ${knownSql()} ${mine}` : mine;
  const soon = isCallKind(kind) ? await goingBackSoon(as).catch(logged('Queue: goingBackSoon()', [])) : [];
  const cols = sql.unsafe(await leadCols());
  const leads = await safe(
    sql`
    select ${cols}, ${isCallKind(kind) ? dncDueSql() : sql`false`} as dnc_due from leads l
    where l.kind = ${kind} and l.status in ${sql(OPEN)} and (l.next_follow_up is null or l.next_follow_up <= ${t}) ${held}
    order by (l.status <> 'new') desc, l.next_follow_up asc nulls last, l.local_number desc, l.lazy_score desc, l.found_at asc
    limit 200`,
    [],
  );
  // A salesperson cannot call a lead it is before 8 AM or after 8 PM for (lib/leadTime.js), so for
  // them those leads go to the end, in the same order, and the lead held for them is one they can
  // call now. The owner and partners may still call them: their order is unchanged.
  if (isCallKind(kind) && !(await mayCallAfterHours().catch(logged('Queue: mayCallAfterHours()', false)))) leads.splice(0, leads.length, ...callableFirst(leads));
  // The lead shown first is held for this caller, so another caller is given a different one. Leads
  // someone else holds keep their place in Up next, marked "Taken by" (Thomas, 2026-12-10).
  let holding = null;
  if (isCallKind(kind) && leads.length) {
    const top = leads.slice(0, 20);
    const got = viewing
      ? (top.find((/** @type {any} */ l) => !heldBy(l, as))?.id ?? null)
      : await holdFirst(
          sql,
          top.map((l) => l.id),
          me,
        ).catch(logged('Queue: holdFirst()', null));
    const at = got ? leads.findIndex((l) => l.id === got) : -1;
    if (at > 0) leads.unshift(...leads.splice(at, 1));
    if (got && !viewing) {
      holding = got;
      // The hold was just written: show it as this caller's, not as the stale value read above.
      leads[0] = { ...leads[0], held_by: me, held_until: null };
    }
  }
  const [{ n: later } = { n: 0 }] = await safe(
    sql`
    select count(*)::int as n from leads l
    where l.kind = ${kind} and l.status in ${sql(OPEN)} and l.next_follow_up > ${t} ${held}`,
    [],
  );
  const [{ n: done } = { n: 0 }] = await safe(
    sql`
    select count(distinct a.lead_id)::int as n from activities a join leads l on l.id = a.lead_id
    where l.kind = ${kind} and a.outcome not in ('note', 'text_reply', 'cant_text')
      and (a.created_at at time zone ${TZ})::date = ${t}`,
    [],
  );
  const [{ n: dncDue } = { n: 0 }] = !isCallKind(kind)
    ? []
    : await sql`
    select count(*)::int as n from leads l
    where l.kind = 'call' and l.status in ${sql(OPEN)} and ${dncDueSql()} and not ${listedSql()} and ${textableSql()} and not ${knownSql()}`.catch(
        logged('Queue: Do Not Call checks', []),
      );
  const [{ n: listed } = { n: 0 }] = !isCallKind(kind)
    ? []
    : await sql`
    select count(*)::int as n from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and ${listedSql()} and not ${knownSql()}`.catch(
        logged('Queue: Do Not Call listed', []),
      );
  // Open call leads texts cannot reach (the chip that links to the Can't text tab) and those still
  // waiting for their line check, in one small read (owner and partners).
  const [{ n: cant, w: unchecked } = { n: 0, w: 0 }] =
    !isCallKind(kind) || sales
      ? []
      : await sql`
    select count(*) filter (where ${cantTextSql()})::int as n, count(*) filter (where ${uncheckedSql()})::int as w
    from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and not ${listedSql()} and not ${knownSql()}`.catch(logged("Queue: Can't text count", []));
  // The caller's own daily goal (set on My profile), shown under the ring.
  const goal = isCallKind(kind) && seen ? await goalOf(seen).catch(logged('Queue: goalOf()', null)) : null;
  const made = goal ? await callsToday(seen).catch(logged('Queue: callsToday()', 0)) : 0;
  const [next, ...rest] = leads;
  const isCall = kind === 'call';
  const total = done + leads.length;

  return (
    <>
      <Nav current={isCall ? 'calls' : 'messages'} />
      <main>
        <div className="pagehead">
          <div>
            <h1>{isCall ? 'Call today' : 'No phone'}</h1>
            <HowSteps kind={isCall ? 'call' : 'message'} />
          </div>
          <div
            className={`progress ring${done ? '' : ' zero'}${done && !leads.length ? ' gold' : ''}`}
            aria-label={`Progress today: ${done} done, ${leads.length} left`}
            style={/** @type {import('react').CSSProperties} */ ({ '--p': total ? done / total : 0 })}
          >
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <defs>
                <linearGradient id="ring-g" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="var(--call)" />
                  <stop offset="1" stopColor="var(--call-2)" />
                </linearGradient>
                <linearGradient id="ring-gold" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#f5b83d" />
                  <stop offset="1" stopColor="#ffe08a" />
                </linearGradient>
              </defs>
              <circle className="ring-bg" cx="60" cy="60" r="52" pathLength="100" />
              <circle className="ring-fg" cx="60" cy="60" r="52" pathLength="100" />
            </svg>
            <div className="ring-mid">
              <CountUp value={leads.length} />
              <span>left today</span>
            </div>
            <small>
              {done} done{later ? ` · ${later} later` : ''}
            </small>
            {goal ? (
              <Link prefetch={false} href="/profile" className={`ring-goal${made >= goal ? ' reached' : ''}`} title="Your daily call goal. Change it on My profile.">
                Goal {made}/{goal}
              </Link>
            ) : null}
          </div>
        </div>
        {soon.length > 0 && (
          <div className="notice going-back" role="status">
            <b>
              Follow up {soon.length === 1 ? 'on this lead' : `on these ${soon.length} leads`} today, or {soon.length === 1 ? 'it goes' : 'they go'} back to the shared pool
            </b>{' '}
            (no call or text for {RELEASE_DAYS} days after the follow-up day):{' '}
            {soon.map((/** @type {Record<string, any>} */ l, /** @type {number} */ i) => (
              <span key={l.id}>
                {i > 0 && ', '}
                <Link prefetch={false} href={`/leads/${l.ref}`}>
                  {l.business}
                </Link>
              </span>
            ))}
            .
          </div>
        )}
        {isCall && dncDue > 0 && !sales && (
          <Link prefetch={false} href="/dnc" className="alert-chip">
            <span className="alert-chip-icon" aria-hidden="true">
              !
            </span>
            <span>
              <b>
                {dncDue} lead{dncDue === 1 ? '' : 's'} need{dncDue === 1 ? 's' : ''} a Do Not Call check
              </b>
              <small>Their Call button stays hidden until checked (every 31 days)</small>
            </span>
            <em>Run the check</em>
          </Link>
        )}
        {isCall && listed > 0 && !sales && (
          <Link prefetch={false} href="/dnc" className="chip dnc-chip" title="These numbers are on the Do Not Call list, so they are left out of this queue">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 2 3.5 4.6v4.6c0 4 2.8 7.3 6.5 8.8 3.7-1.5 6.5-4.8 6.5-8.8V4.6z" />
              <path d="m6.6 6.6 6.8 6.8" />
            </svg>
            <CountUp value={listed} />
            <span>on Do Not Call, kept out of this queue</span>
            <i aria-hidden="true">→</i>
          </Link>
        )}
        {isCall && cant > 0 && !sales && (
          <Link
            prefetch={false}
            href="/cant-text"
            className="chip dnc-chip cant-chip"
            title="Texts can't reach these numbers (landline, internet phone or a text that bounced), so they are left out of this queue"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3.5 4.5h13v9h-7l-4 3v-3h-2z" />
              <path d="m3 3 14 14" />
            </svg>
            <CountUp value={cant} />
            <span>can't get texts, kept out of this queue</span>
            <i aria-hidden="true">→</i>
          </Link>
        )}
        {isCall && unchecked > 0 && !sales && (
          <p className="chip quiet" title="Twilio checks whether each new number is a cell phone (once, $0.008). Only cell phones come into Call today.">
            <CountUp value={unchecked} />
            <span>waiting for the cell phone check, they come in once it says cell phone</span>
          </p>
        )}
        {!next && (
          <p className="empty all-done">
            <span className="done-mark" aria-hidden="true">
              <svg viewBox="0 0 52 52">
                <circle cx="26" cy="26" r="24" pathLength="100" />
                <path d="m15 27 7 7 15-16" pathLength="100" />
              </svg>
              {Array.from({ length: 12 }, (_, k) => (
                <i key={k} />
              ))}
            </span>
            <b>All done for today.</b>
            <br />
            New leads appear here after each lead finder run, twice a day (about 6:17 AM and 2:17 PM).
          </p>
        )}
        {/* The next lead grows out of its Up next row: both carry the same view-transition name. */}
        {next && (
          <ViewTransition key={next.id} name={`lead-${next.id}`} share="morph">
            <div className="lead-in">
              <LeadCard lead={next} />
              {holding && <KeepHold id={holding} />}
            </div>
          </ViewTransition>
        )}
        {rest.length > 0 && (
          <>
            <h3 className="sub">Up next</h3>
            <ul className="list">
              {rest.map((l) => {
                const clock = isCall ? leadClock(l.phone) : null;
                return (
                  <ViewTransition key={l.id} name={`lead-${l.id}`} share="morph">
                    <li className={clock?.afterHours ? 'after-hours' : undefined}>
                      <Link prefetch={false} href={`/leads/${l.ref}`}>
                        <span className="list-main">
                          <b>
                            {l.business}
                            <SpanishMark lead={l} />
                            {clock?.afterHours && <span className="after-hours-star" role="img" aria-label={AFTER_HOURS_LABEL} />}
                          </b>
                          <small>
                            <SourceTag lead={l} />
                            {[l.trade, l.city].filter(Boolean).join(', ')}
                          </small>
                        </span>
                        <span className="list-side">
                          {clock && <LeadTime zone={clock.zone} first={`${clock.time} ${clock.abbr}`} late={clock.afterHours} why={clock.why} />}
                          {heldBy(l, as) && (
                            <span className="pill busy">
                              Taken by <Who name={heldBy(l, as) || ''} />
                            </span>
                          )}
                          {l.dnc_due && <span className="pill dnc-due">Needs a Do Not Call check</span>}
                          {l.next_follow_up && <small>due {fmtDate(l.next_follow_up)}</small>}
                          <span className={`pill s-${l.status}`}>{STATUSES[l.status]}</span>
                        </span>
                      </Link>
                    </li>
                  </ViewTransition>
                );
              })}
            </ul>
          </>
        )}
      </main>
      <Undo />
    </>
  );
}
