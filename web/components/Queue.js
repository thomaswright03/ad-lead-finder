import Link from 'next/link';
import { isOwner, requireAuth, who } from '@/lib/auth';
import { TZ, fmtDate, safe, sql, today } from '@/lib/db';
import { dncTable } from '@/lib/dnc';
import { OPEN, STATUSES } from '@/lib/outcomes';
import LeadCard from './LeadCard';
import Nav from './Nav';
import Pipeline from './Pipeline';
import { logged } from '@/lib/log';

const isCallKind = (kind) => kind === 'call';

// Follow-ups that are due come first, then new leads: Arizona numbers, then the laziest ads.
export default async function Queue({ kind }) {
  await requireAuth();
  const t = today();
  const leads = await safe(sql`
    select * from leads
    where kind = ${kind} and status in ${sql(OPEN)} and (next_follow_up is null or next_follow_up <= ${t})
    order by (status <> 'new') desc, next_follow_up asc nulls last, local_number desc, lazy_score desc, found_at asc
    limit 200`, []);
  const [{ n: later } = { n: 0 }] = await safe(sql`
    select count(*)::int as n from leads
    where kind = ${kind} and status in ${sql(OPEN)} and next_follow_up > ${t}`, []);
  const [{ n: done } = { n: 0 }] = await safe(sql`
    select count(distinct a.lead_id)::int as n from activities a join leads l on l.id = a.lead_id
    where l.kind = ${kind} and a.outcome not in ('note', 'text_reply')
      and (a.created_at at time zone ${TZ})::date = ${t}`, []);
  await dncTable().catch(logged('Queue: dncTable()', {}));
  const [{ n: dncDue } = { n: 0 }] = !isCallKind(kind) ? [] : await sql`
    select count(*)::int as n from leads l left join dnc_checks d
      on d.phone = right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)
    where l.kind = 'call' and l.status in ${sql(OPEN)} and length(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')) >= 10
      and (d.phone is null or d.checked_at < now() - interval '31 days')`.catch(logged('Queue: Do Not Call checks', []));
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
                ? 'One business at a time. Follow the steps, tap what happened, and the next one appears.'
                : 'These businesses had no phone number. Message each one yourself; nothing here sends by itself.'}
            </p>
          </div>
          <div className="progress" aria-label="Progress today">
            <b>{leads.length}</b><span>left today</span>
            <div className="track"><i style={{ width: `${total ? (done / total) * 100 : 0}%` }} /></div>
            <small>{done} done{later ? ` · ${later} scheduled for later` : ''}</small>
          </div>
        </div>
        {isCall && dncDue > 0 && (
          <p className="notice">
            <b>{dncDue} lead{dncDue === 1 ? ' has' : 's have'} not been checked against the Do Not Call Registry in the last 31 days.</b>{' '}
            Their Call button is hidden until they are. <Link href="/dnc">Run the check</Link>
          </p>
        )}
        {!next && <p className="empty"><b>All done for today.</b><br />New leads appear here each morning after the lead finder runs.</p>}
        {next && <LeadCard lead={next} />}
        {rest.length > 0 && (
          <>
            <h3 className="sub">Up next</h3>
            <ul className="list">
              {rest.map((l) => (
                <li key={l.id}>
                  <Link href={`/leads/${l.id}`}>
                    <span className="list-main"><b>{l.business}</b><small>{[l.trade, l.city].filter(Boolean).join(', ')}</small></span>
                    <span className="list-side">
                      {l.next_follow_up && <small>due {fmtDate(l.next_follow_up)}</small>}
                      <span className={`pill s-${l.status}`}>{STATUSES[l.status]}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </>
  );
}
