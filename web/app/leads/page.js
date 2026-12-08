import Link from 'next/link';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { fmtDate, fmtTime, safe, sql } from '@/lib/db';
import { STATUSES } from '@/lib/outcomes';
import { leadsAt } from '@/lib/pipeline';
import { STEP_NAMES } from '@/lib/pipelineWords';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All leads' };

export default async function Leads({ searchParams }) {
  await requireAuth();
  const sp = await searchParams;
  const status = STATUSES[sp.status] ? sp.status : '';
  const q = String(sp.q || '').trim().slice(0, 100);
  // The Find leads stop on the pipeline strip opens this page showing only what was found today.
  const step = sp.step === 'new' ? 'new' : '';
  const atStep = step ? await leadsAt(step) : null;
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const leads = await safe(sql`
    select * from leads
    where ${status ? sql`status = ${status}` : sql`true`}
      and ${atStep ? sql`id in ${sql(atStep.length ? atStep : [0])}` : sql`true`}
      and ${q ? sql`(business ilike ${like} or phone ilike ${like} or city ilike ${like} or trade ilike ${like})` : sql`true`}
    order by found_at desc, id desc limit 500`, []);

  return (
    <>
      <Nav current={step || 'leads'} />
      <main>
        <h1>All leads</h1>
        {step && (
          <p className="stepfilter">
            <span>Pipeline step: <b>{STEP_NAMES[step]}</b></span>
            <Link href="/leads">Show all</Link>
          </p>
        )}
        <form className="row filter">
          {step && <input type="hidden" name="step" value={step} />}
          <input name="q" className="grow" placeholder="Search by business, phone or city" defaultValue={q} />
          <select name="status" defaultValue={status}>
            <option value="">Any status</option>
            {Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn primary">Search</button>
        </form>
        <p className="muted">{leads.length} lead{leads.length === 1 ? '' : 's'}</p>
        <div className="scroll">
          <table>
            <thead>
              <tr><th>Business</th><th>Phone</th><th>Trade, city</th><th>Status</th><th>Tries</th><th>Last contact</th><th>Follow up</th><th>Found</th></tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td><Link href={`/leads/${l.id}`}>{l.business}</Link></td>
                  <td>{l.phone || <span className="muted">no phone</span>}</td>
                  <td className="muted">{[l.trade, l.city].filter(Boolean).join(', ')}</td>
                  <td><span className={`pill s-${l.status}`}>{STATUSES[l.status] || l.status}</span></td>
                  <td>{l.attempts}</td>
                  <td className="muted">{fmtTime(l.last_contacted_at)}</td>
                  <td className="muted">{fmtDate(l.next_follow_up)}</td>
                  <td className="muted">{fmtTime(l.found_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </>
  );
}
