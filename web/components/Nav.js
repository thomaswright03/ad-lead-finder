import Link from 'next/link';
import { logout } from '@/lib/actions';
import { session, who } from '@/lib/auth';
import { safe, sql, today } from '@/lib/db';
import { dncTable } from '@/lib/dnc';
import { OPEN } from '@/lib/outcomes';

export default async function Nav({ current, wide }) {
  const rows = await safe(sql`
    select kind, count(*)::int as n from leads
    where status in ${sql(OPEN)} and (next_follow_up is null or next_follow_up <= ${today()})
    group by kind`, []);
  const n = Object.fromEntries(rows.map((r) => [r.kind, r.n]));
  const [{ n: unread } = { n: 0 }] = await safe(sql`select count(*)::int as n from texts where direction = 'in' and not seen`, []);
  const [{ n: bot } = { n: 0 }] = await safe(sql`
    select (select count(*) from bot_drafts where status = 'draft')::int
         + (select count(*) from leads where bot_hold is not null)::int as n`, []).catch(() => []);
  await dncTable().catch(() => {});
  const [{ n: dncDue } = { n: 0 }] = await sql`
    select count(*)::int as n from leads l left join dnc_checks d
      on d.phone = right(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g'), 10)
    where l.kind = 'call' and l.status in ${sql(OPEN)} and length(regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g')) >= 10
      and (d.phone is null or d.checked_at < now() - interval '31 days')`.catch(() => []);
  const owner = (await session())?.role === 'owner';
  const item = (href, key, label, count, hot) => (
    <Link href={href} className={current === key ? 'on' : ''}>
      {label}{count ? <span className={`count${hot ? ' hot' : ''}`}>{count}</span> : null}
    </Link>
  );
  return (
    <nav>
      <div className={`nav-in${wide ? ' wide' : ''}`}>
        <Link href="/" className="brand">Lead calls</Link>
        <div className="tabs">
          {item('/', 'calls', 'Call today', n.call)}
          {item('/messages', 'messages', 'No phone', n.message)}
          {item('/texts', 'texts', 'Texts', unread, true)}
          {item('/leads', 'leads', 'All leads')}
          {item('/bot', 'bot', 'Bot', bot, true)}
          {owner && item('/import', 'import', 'Import')}
          {item('/dnc', 'dnc', 'Do Not Call', dncDue, true)}
          {item('/report', 'report', 'Results')}
          {item('/payouts', 'payouts', 'Payouts')}
        </div>
        <form action={logout} className="me"><span className="muted">{await who()}</span><button className="link">Sign out</button></form>
      </div>
    </nav>
  );
}
