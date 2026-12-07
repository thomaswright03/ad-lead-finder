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
        <p className="muted">One row per conversation. Each text is sent by you from a lead's page; nothing here sends by itself.</p>
        {!rows.length && <p className="empty">No texts yet. Open a lead and use the Texts box to send the first one.</p>}
        {rows.length > 0 && (
          <table>
            <tbody>
              {rows.map((r) => (
                <tr key={r.phone}>
                  <td>{r.lead_id ? <Link href={`/leads/${r.lead_id}`}>{r.business}</Link> : `Unknown number ${r.phone}`}
                    {r.unread > 0 && <span className="pill s-sold"> {r.unread} new</span>}</td>
                  <td className="muted">{r.direction === 'in' ? 'Them: ' : 'You: '}{r.body.slice(0, 90)}</td>
                  <td className="muted">{fmtTime(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
    </>
  );
}
