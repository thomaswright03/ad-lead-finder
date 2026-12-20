import Link from 'next/link';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { seenLevel } from '@/lib/access';
import { fmtTime } from '@/lib/db';
import { listFor, STEPS, STOPS, WINDOWS } from '@/lib/results';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Results list' };
const money = (n) => `$${Number(n || 0).toFixed(2)}`;

// The records behind one number on Results.
export default async function ResultList({ searchParams }) {
  const me = await requireAuth();
  const sales = (await seenLevel()) === 'sales';
  const sp = await searchParams;
  const EXTRA = [['other', 'Other orders'], ['otherPaid', 'Other orders, paid'], ...STOPS.map(([k, label]) => [`stop-${k}`, `Stopped at ${label}`])];
  const what = [...STEPS, ...EXTRA].some(([k]) => k === sp?.what) ? sp.what : 'found';
  const days = WINDOWS.some(([d]) => String(d) === sp?.days) ? Number(sp.days) : 7;
  const label = [...STEPS, ...EXTRA].find(([k]) => k === what)?.[1] || '';
  const when = String(WINDOWS.find(([d]) => d === days)?.[1] || '').toLowerCase();
  const { kind, rows } = await listFor(what, days, sales ? me.name : '');
  return (
    <>
      <Nav current="report" />
      <main id="main" tabIndex={-1}>
        <p>
          <Link prefetch={false} href="/report">
            ← Results
          </Link>
        </p>
        <h1>
          {label}: {when}
        </h1>
        <p className="muted">
          {rows.length} {kind === 'orders' ? `order${rows.length === 1 ? '' : 's'}` : `lead${rows.length === 1 ? '' : 's'}`}
          {rows.length === 300 ? ' (the latest 300)' : ''}
          {sales ? ' of your own. The total on Results counts the whole team.' : '.'}
        </p>
        {!rows.length && <p className="empty">None in this period.</p>}
        {kind === 'orders' && rows.length > 0 && (
          <ul className="list">
            {rows.map((o) => (
              <li key={o.id}>
                <div className="list-row">
                  <span className="list-main">
                    <b>{o.business || 'Unnamed business'}</b>
                    <small>
                      {o.package} · {money(o.price)} · {o.status === 'paid' ? `paid ${fmtTime(o.paid_at)}` : `ordered ${fmtTime(o.created_at)}, not paid`}
                      {o.source === 'text' ? ' · ordered by text' : o.source === 'email' ? ' · ordered by email' : ' · on the website'}
                    </small>
                  </span>
                  <span className="list-side">
                    {o.lead_ref ? (
                      <Link prefetch={false} href={`/leads/${o.lead_ref}`}>
                        Open the lead
                      </Link>
                    ) : (
                      <span className="muted">No matching lead</span>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        {kind === 'leads' && rows.length > 0 && (
          <ul className="list">
            {rows.map((l) => (
              <li key={l.id}>
                <div className="list-row">
                  <span className="list-main">
                    <Link prefetch={false} href={`/leads/${l.ref}`}>
                      <b>{l.business}</b>
                    </Link>
                    <small>{[l.city, `found ${fmtTime(l.found_at)}`].filter(Boolean).join(' · ')}</small>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
