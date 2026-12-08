import Link from 'next/link';
import { ViewTransition } from 'react';
import CountUp from './CountUp';
import { isOwner, requireAuth, who } from '@/lib/auth';
import { TZ, fmtDate, safe, sql, today } from '@/lib/db';
import { dncDueSql, dncTable, listedSql, outsideAreaSql } from '@/lib/dnc';
import { OPEN, STATUSES } from '@/lib/outcomes';
import LeadCard from './LeadCard';
import Nav from './Nav';
import Pipeline from './Pipeline';
import Undo from './Undo';
import { logged } from '@/lib/log';
import { heldByOtherSql, holdFirst } from '@/lib/holds';

const isCallKind = (kind) => kind === 'call';

// Follow-ups that are due come first, then new leads: Arizona numbers, then the laziest ads.
export default async function Queue({ kind }) {
  await requireAuth();
  const t = today();
  await dncTable().catch(logged('Queue: dncTable()', {}));
  // A number on the Do Not Call Registry never enters the call queue (it is on the Do Not Call
  // page instead). A number that still needs its check stays, marked, with its Call button hidden.
  // A number outside the area codes we call (lib/areas.js) is kept for later but never enters the queue.
  const held = isCallKind(kind) ? sql`and not ${listedSql()} and not ${outsideAreaSql()}` : sql``;
  // Leads another caller has open right now go to the end (lib/holds.js).
  const me = await who();
  const leads = await safe(sql`
    select l.*, ${isCallKind(kind) ? dncDueSql() : sql`false`} as dnc_due from leads l
    where l.kind = ${kind} and l.status in ${sql(OPEN)} and (l.next_follow_up is null or l.next_follow_up <= ${t}) ${held}
    order by ${heldByOtherSql(sql, me)} asc, (l.status <> 'new') desc, l.next_follow_up asc nulls last, l.local_number desc, l.lazy_score desc, l.found_at asc
    limit 200`, []);
  // The lead shown first is held for this caller, so another caller is given a different one.
  if (isCallKind(kind) && leads.length) {
    const got = await holdFirst(sql, leads.slice(0, 20).map((l) => l.id), me).catch(logged('Queue: holdFirst()', null));
    const at = got ? leads.findIndex((l) => l.id === got) : -1;
    if (at > 0) leads.unshift(...leads.splice(at, 1));
  }
  const [{ n: later } = { n: 0 }] = await safe(sql`
    select count(*)::int as n from leads l
    where l.kind = ${kind} and l.status in ${sql(OPEN)} and l.next_follow_up > ${t} ${held}`, []);
  const [{ n: done } = { n: 0 }] = await safe(sql`
    select count(distinct a.lead_id)::int as n from activities a join leads l on l.id = a.lead_id
    where l.kind = ${kind} and a.outcome not in ('note', 'text_reply')
      and (a.created_at at time zone ${TZ})::date = ${t}`, []);
  const [{ n: dncDue } = { n: 0 }] = !isCallKind(kind) ? [] : await sql`
    select count(*)::int as n from leads l
    where l.kind = 'call' and l.status in ${sql(OPEN)} and ${dncDueSql()} and not ${listedSql()}`.catch(logged('Queue: Do Not Call checks', []));
  const [{ n: outside } = { n: 0 }] = !isCallKind(kind) ? [] : await sql`
    select count(*)::int as n from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and ${outsideAreaSql()}`.catch(logged('Queue: outside area codes', []));
  const [{ n: listed } = { n: 0 }] = !isCallKind(kind) ? [] : await sql`
    select count(*)::int as n from leads l where l.kind = 'call' and l.status in ${sql(OPEN)} and ${listedSql()}`.catch(logged('Queue: Do Not Call listed', []));
  const [next, ...rest] = leads;
  const isCall = kind === 'call';
  const total = done + leads.length;

  return (
    <>
      <Nav current={isCall ? 'calls' : 'messages'} />
      <main>
        {isCall && <Pipeline owner={await isOwner()} name={await who()} />}
        <div className="pagehead">
          <div>
            <h1>{isCall ? 'Call today' : 'No phone number'}</h1>
            <p className="muted">
              {isCall
                ? 'One business at a time. Call, tap what happened, and the next one appears.'
                : 'These businesses had no phone number. Message each one yourself; nothing here sends by itself.'}
            </p>
          </div>
          <div className="progress" aria-label="Progress today">
            <CountUp value={leads.length} /><span>left today</span>
            <div className="track"><i style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
            <small>{done} done{later ? ` · ${later} scheduled for later` : ''}</small>
          </div>
        </div>
        {isCall && dncDue > 0 && (
          <p className="notice">
            <b>{dncDue} lead{dncDue === 1 ? ' has' : 's have'} not been checked against the Do Not Call Registry in the last 31 days.</b>{' '}
            They stay in the queue marked &ldquo;Needs a Do Not Call check&rdquo;, with the Call button hidden until they are. <Link href="/dnc">Run the check</Link>
          </p>
        )}
        {isCall && listed > 0 && (
          <p className="muted">
            {listed} lead{listed === 1 ? ' is' : 's are'} on the Do Not Call list and left out of this queue. <Link href="/dnc">See them on the Do Not Call page</Link>.
          </p>
        )}
        {isCall && outside > 0 && (
          <p className="muted">
            {outside} lead{outside === 1 ? ' has a number' : 's have numbers'} outside our area codes, saved for later and left out of this queue. <Link href="/dnc#outside">See them by area code</Link>.
          </p>
        )}
        {!next && <p className="empty"><b>All done for today.</b><br />New leads appear here each morning after the lead finder runs.</p>}
        {/* The next lead grows out of its Up next row: both carry the same view-transition name. */}
        {next && <ViewTransition key={next.id} name={`lead-${next.id}`} share="morph"><div className="lead-in"><LeadCard lead={next} /></div></ViewTransition>}
        {rest.length > 0 && (
          <>
            <h3 className="sub">Up next</h3>
            <ul className="list">
              {rest.map((l) => (
                <ViewTransition key={l.id} name={`lead-${l.id}`} share="morph"><li>
                  <Link href={`/leads/${l.id}`}>
                    <span className="list-main"><b>{l.business}</b><small>{[l.trade, l.city].filter(Boolean).join(', ')}</small></span>
                    <span className="list-side">
                      {l.dnc_due && <span className="pill dnc-due">Needs a Do Not Call check</span>}
                      {l.next_follow_up && <small>due {fmtDate(l.next_follow_up)}</small>}
                      <span className={`pill s-${l.status}`}>{STATUSES[l.status]}</span>
                    </span>
                  </Link>
                </li></ViewTransition>
              ))}
            </ul>
          </>
        )}
      </main>
      <Undo />
    </>
  );
}
