import Link from 'next/link';
import Nav from '@/components/Nav';
import { requireOwner } from '@/lib/auth';
import { handLeads } from '@/lib/handTest';
import { HAND_COUNT, HAND_GROUPS, smsHref } from '@/lib/handTestRules.js';
import { putBackHandTest, setAsideHandTest } from '@/lib/actions';
import { STATUSES } from '@/lib/outcomes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Hand test' };

// Thomas's hand test (2026-12-15): 30 random Call today leads set aside for him to text by hand from
// his own phone, 10 at noon, 10 at 2:30 PM and 10 at 5 PM, to see what works before it is automated.
// While set aside they are out of Call today, the auto "I know them" sender and everyone's queue
// (lib/closer.js knownSql). Owner only. Read once when the page opens (not refreshed by Live.js).
export default async function HandTestPage() {
  await requireOwner();
  const leads = await handLeads();
  return (
    <>
      <Nav current="hand-test" />
      <main id="main" tabIndex={-1}>
        <h1>Hand test</h1>
        <p className="muted">
          Leads set aside for you to text by hand from your own phone. While they are here they are out of Call today, the Auto Send sender and everyone else&apos;s queue. Log what
          happened on each lead&apos;s page. &quot;Put back&quot; returns a lead to Call today.
        </p>
        {leads.length === 0 ? (
          <form action={setAsideHandTest}>
            <p className="empty">No leads are set aside.</p>
            <button type="submit">Set aside {HAND_COUNT} random leads from Call today</button>
          </form>
        ) : (
          <>
            {HAND_GROUPS.map((g) => {
              const mine = leads.filter((/** @type {any} */ l) => l.tag === g.tag);
              if (!mine.length) return null;
              return (
                <section key={g.tag}>
                  <h2>
                    {g.time} ({mine.length})
                  </h2>
                  <ul className="list">
                    {mine.map((/** @type {Record<string, any>} */ l) => (
                      <li key={l.id}>
                        <span className="list-main">
                          <b>
                            <Link prefetch={false} href={`/leads/${l.ref}`}>
                              {l.business}
                            </Link>
                          </b>
                          <small>
                            {smsHref(l.phone) ? <a href={smsHref(l.phone) || undefined}>{l.phone}</a> : l.phone}
                            {[l.trade, l.city, l.line_type === 'mobile' ? 'cell' : l.line_type].filter(Boolean).map((x) => ` · ${x}`)}
                          </small>
                        </span>
                        <span className="list-side">
                          <span className={`pill s-${l.status}`}>{/** @type {Record<string, string>} */ (STATUSES)[l.status] || l.status}</span>
                          <form action={putBackHandTest}>
                            <input type="hidden" name="lead_id" value={l.id} />
                            <button type="submit" className="link">
                              Put back
                            </button>
                          </form>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
            <form action={putBackHandTest}>
              <button type="submit">Put all {leads.length} back in Call today</button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
