import CallStats from '@/components/CallStats';
import CountUp from '@/components/CountUp';
import Link from 'next/link';
import Nav from '@/components/Nav';
import { funnelFor, rate, STEPS, WINDOWS } from '@/lib/results';
import { requireAuth } from '@/lib/auth';
import { TZ, safe, sql, today } from '@/lib/db';
import { OUTCOMES, STATUSES } from '@/lib/outcomes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Results' };
const money = (n) => `$${Number(n || 0).toFixed(2)}`;

/** @param {{ rows: any[], labels?: Record<string, string> }} props */
function Bars({ rows, labels }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <table className="bars">
      <tbody>
        {rows.map((r) => (
          <tr key={r.k}>
            <td>{labels?.[r.k] || r.k}</td>
            <td className="bar"><span style={{ width: `${(r.n / max) * 100}%` }} /></td>
            <td className="num">{r.n}</td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td className="muted">Nothing yet</td></tr>}
      </tbody>
    </table>
  );
}

export default async function Report({ searchParams }) {
  const sp = await searchParams;
  await requireAuth();
  const t = today();
  const day = sql`(created_at at time zone ${TZ})::date`;
  const [tot = {}] = await safe(sql`
    select count(*) filter (where ${day} = ${t})::int as today,
           count(*) filter (where ${day} > ${t}::date - 7)::int as week,
           count(*)::int as all_time
    from activities where outcome <> 'note'`, []);
  const [lead = {}] = await safe(sql`
    select count(*)::int as total,
           count(*) filter (where attempts > 0)::int as contacted,
           count(*) filter (where status in ('interested', 'mockup_sent', 'sold'))::int as interested,
           count(*) filter (where status = 'sold')::int as sold
    from leads`, []);
  const outcomes = await safe(sql`
    select outcome as k, count(*)::int as n from activities
    where outcome <> 'note' and ${day} > ${t}::date - 30 group by 1 order by 2 desc`, []);
  const statuses = await safe(sql`select status as k, count(*)::int as n from leads group by 1 order by 2 desc`, []);
  const days = await safe(sql`
    select to_char(d, 'Dy Mon DD') as k, count(*)::int as n
    from (select ${day} as d from activities where outcome <> 'note') x
    where d > ${t}::date - 14 group by d order by d desc`, []);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  const funnels = await Promise.all(WINDOWS.map(([d]) => funnelFor(d).catch((e) => { console.error('Results not counted:', e.message); return null; })));
  const labels = Object.fromEntries(Object.entries(OUTCOMES).map(([k, o]) => [k, o.label]));

  return (
    <>
      <Nav current="report" />
      <main>
        <h1>Results</h1>
        <p className="muted">From a lead found to a paid order. The percentage under each number is how many made it from the step before. Tap a number to see who it is.</p>
        <div className="funnel-wrap">
          <table className="funnel">
            <thead><tr><th scope="col">Step</th>{WINDOWS.map(([d, label]) => <th key={d} scope="col">{label}</th>)}</tr></thead>
            <tbody>
              {STEPS.map(([what, label], i) => (
                <tr key={what}>
                  <th scope="row">{label}</th>
                  {funnels.map((f, j) => (
                    <td key={WINDOWS[j][0]}>
                      {f ? <><Link href={`/report/list?what=${what}&days=${WINDOWS[j][0]}`} className="funnel-n">{f[what]}</Link>
                        {i > 0 && <small>{rate(f[what], f[STEPS[i - 1][0]])}</small>}</> : <span className="muted">–</span>}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="funnel-money">
                <th scope="row">Money taken in</th>
                {funnels.map((f, j) => <td key={WINDOWS[j][0]}>{f ? <Link href={`/report/list?what=paid&days=${WINDOWS[j][0]}`} className="funnel-n">{money(f.revenue)}</Link> : '–'}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
        <h3 className="sub">Calling</h3>
        <CallStats range={typeof sp?.range === 'string' ? sp.range : undefined} />
        <div className="tiles">
          <div><CountUp value={tot.today || 0} /><span>calls and messages today</span></div>
          <div><CountUp value={tot.week || 0} /><span>in the last 7 days</span></div>
          <div><b>{lead.contacted || 0} of {lead.total || 0}</b><span>leads contacted</span></div>
          <div><CountUp value={lead.interested || 0} /><span>interested{lead.contacted ? ` (${pct(lead.interested, lead.contacted)} of contacted)` : ''}</span></div>
          <div><CountUp value={lead.sold || 0} /><span>marked Sold on a call{lead.contacted ? ` (${pct(lead.sold, lead.contacted)} of contacted)` : ''}</span></div>
        </div>
        <div className="cols">
          <section><h3>What happened, last 30 days</h3><Bars rows={outcomes} labels={labels} /></section>
          <section><h3>Where every lead stands</h3><Bars rows={statuses} labels={STATUSES} /></section>
        </div>
        <section><h3>Calls and messages per day, last 14 days</h3><Bars rows={days} /></section>
      </main>
    </>
  );
}
