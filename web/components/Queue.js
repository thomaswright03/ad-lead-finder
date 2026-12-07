import Link from 'next/link';
import { requireAuth } from '@/lib/auth';
import { fmtDate, safe, sql, today } from '@/lib/db';
import { OPEN, STATUSES } from '@/lib/outcomes';
import LeadCard from './LeadCard';
import Nav from './Nav';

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
  const [next, ...rest] = leads;
  const isCall = kind === 'call';

  return (
    <>
      <Nav current={isCall ? 'calls' : 'messages'} />
      <main>
        <h1>{isCall ? 'Call queue' : 'Message queue'}</h1>
        <p className="muted">
          {leads.length} to {isCall ? 'call' : 'message'} today, {later} scheduled for later.
          {!isCall && ' These companies had no phone number anywhere. Send each message yourself; nothing here sends automatically.'}
        </p>
        {!next && <p className="empty">Nothing left for today. New leads appear here after the lead finder runs.</p>}
        {next && <LeadCard lead={next} />}
        {rest.length > 0 && (
          <>
            <h3>Up next</h3>
            <table>
              <tbody>
                {rest.map((l) => (
                  <tr key={l.id}>
                    <td><Link href={`/leads/${l.id}`}>{l.business}</Link>{l.flyer_status === 'done' && <span className="pill s-sold"> flyer ready</span>}{l.flyer_status === 'needs_photo' && <span className="pill"> needs photo</span>}</td>
                    <td>{l.phone || ''}</td>
                    <td className="muted">{[l.trade, l.city].filter(Boolean).join(', ')}</td>
                    <td><span className={`pill s-${l.status}`}>{STATUSES[l.status]}</span></td>
                    <td className="muted">{l.next_follow_up ? `due ${fmtDate(l.next_follow_up)}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </main>
    </>
  );
}
