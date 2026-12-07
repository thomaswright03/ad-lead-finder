import Link from 'next/link';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { fmtTime, sql } from '@/lib/db';
import { textTables } from '@/lib/texts';

export const dynamic = 'force-dynamic';

// Every conversation, newest first. Replies you have not opened yet are marked.
export default async function TextsPage() {
  await requireAuth();
  const rows = await textTables().then(() => sql`
    select distinct on (t.phone) t.phone, t.lead_id, t.direction, t.body, t.created_at, l.business,
           (select count(*)::int from texts u where u.phone = t.phone and u.direction = 'in' and not u.seen) as unread
    from texts t left join leads l on l.id = t.lead_id
    order by t.phone, t.created_at desc, t.id desc`).catch(() => []);
  rows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return (
    <>
      <Nav current="texts" />
      <main>
        <h1>Texts</h1>
        <p className="muted">Every text conversation, newest first. Tap one to open that business and reply.</p>
        {!rows.length && <p className="empty">No texts yet. Texts you send from a business's page show up here, along with their replies.</p>}
        {rows.length > 0 && (
          <ul className="list">
            {rows.map((r) => (
              <li key={r.phone}>
                {r.lead_id ? (
                  <Link href={`/leads/${r.lead_id}`}>
                    <span className="list-main"><b>{r.business}</b><small>{r.direction === 'in' ? 'Them: ' : 'You: '}{r.body.slice(0, 110)}</small></span>
                    <span className="list-side">
                      <small>{fmtTime(r.created_at)}</small>
                      {r.unread > 0 && <span className="pill new">{r.unread} new</span>}
                    </span>
                  </Link>
                ) : (
                  <div className="list-row">
                    <span className="list-main"><b>Unknown number {r.phone}</b><small>Them: {r.body.slice(0, 110)}</small></span>
                    <span className="list-side"><small>{fmtTime(r.created_at)}</small></span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}
