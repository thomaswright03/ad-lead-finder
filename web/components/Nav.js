import Link from 'next/link';
import { logout } from '@/lib/actions';
import { safe, sql, today } from '@/lib/db';
import { OPEN } from '@/lib/outcomes';

export default async function Nav({ current }) {
  const rows = await safe(sql`
    select kind, count(*)::int as n from leads
    where status in ${sql(OPEN)} and (next_follow_up is null or next_follow_up <= ${today()})
    group by kind`, []);
  const n = Object.fromEntries(rows.map((r) => [r.kind, r.n]));
  const [{ n: unread } = { n: 0 }] = await safe(sql`select count(*)::int as n from texts where direction = 'in' and not seen`, []);
  const item = (href, key, label, count) => (
    <Link href={href} className={current === key ? 'on' : ''}>
      {label}{count !== undefined && <span className="count">{count}</span>}
    </Link>
  );
  return (
    <nav>
      <strong>Lead calls</strong>
      {item('/', 'calls', 'Call queue', n.call || 0)}
      {item('/messages', 'messages', 'Message queue', n.message || 0)}
      {item('/texts', 'texts', 'Texts', unread || undefined)}
      {item('/leads', 'leads', 'All leads')}
      {item('/report', 'report', 'Report')}
      <form action={logout}><button className="link">Sign out</button></form>
    </nav>
  );
}
