import Link from 'next/link';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { fmtDate, fmtTime, safe, sql } from '@/lib/db';
import { STATUSES } from '@/lib/outcomes';
import { leadsAt } from '@/lib/pipeline';
import { STEP_NAMES } from '@/lib/pipelineWords';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All leads' };
const PER_PAGE = 100;

export default async function Leads({ searchParams }) {
  await requireAuth();
  const sp = await searchParams;
  const status = STATUSES[sp.status] ? sp.status : '';
  const q = String(sp.q || '').trim().slice(0, 100);
  // The Find leads stop on the pipeline strip opens this page showing only what was found today.
  const step = sp.step === 'new' ? 'new' : '';
  const atStep = step ? await leadsAt(step) : null;
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const where = sql`
    where ${status ? sql`status = ${status}` : sql`true`}
      and ${atStep ? sql`id in ${sql(atStep.length ? atStep : [0])}` : sql`true`}
      and ${q ? sql`(business ilike ${like} or phone ilike ${like} or city ilike ${like} or trade ilike ${like})` : sql`true`}`;
  const [{ n: total } = { n: 0 }] = await safe(sql`select count(*)::int as n from leads ${where}`, []);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page, 10) || 1));
  const leads = await safe(sql`
    select * from leads ${where}
    order by found_at desc, id desc limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`, []);
  const first = total ? (page - 1) * PER_PAGE + 1 : 0;
  const last = (page - 1) * PER_PAGE + leads.length;
  // Every link keeps the search, the status and the step, so paging never loses a filter.
  const href = (p) => `/leads?${new URLSearchParams(Object.entries({ q, status, step, page: p > 1 ? String(p) : '' }).filter(([, v]) => v))}`;
  const n = (x) => x.toLocaleString('en-US');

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
        <p className="muted" aria-live="polite">
          {total ? <>Showing {n(first)}–{n(last)} of {n(total)} lead{total === 1 ? '' : 's'}</> : 'No leads match.'}
        </p>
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
        {pages > 1 && (
          <nav className="pager" aria-label="Pages of leads">
            {page > 1 ? <Link href={href(1)}>« First</Link> : <span>« First</span>}
            {page > 1 ? <Link href={href(page - 1)} rel="prev">‹ Newer</Link> : <span>‹ Newer</span>}
            <b>Page {n(page)} of {n(pages)}</b>
            {page < pages ? <Link href={href(page + 1)} rel="next">Older ›</Link> : <span>Older ›</span>}
            {page < pages ? <Link href={href(pages)}>Last »</Link> : <span>Last »</span>}
          </nav>
        )}
      </main>
    </>
  );
}
