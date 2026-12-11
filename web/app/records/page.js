import Nav from '@/components/Nav';
import DeleteOld from '@/components/DeleteOld';
import { requireAuth } from '@/lib/auth';
import { acting, seenLevel, salesAway } from '@/lib/access';
import { fmtDate } from '@/lib/db';
import { pastDue } from '@/lib/records';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Old records' };

export default async function Records() {
  await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  // Deleting needs the owner's PIN, so salespeople get no box to try it (Thomas, 2026-12-11).
  const sales = (await seenLevel()) === 'sales';
  const own = (await acting()).level === 'partner'; // a partner types their own password, not the PIN
  const groups = await pastDue();
  const due = groups.filter((g) => g.count > 0);
  return (
    <>
      <Nav current="records" />
      <main id="main" tabIndex={-1} className="wide">
        <h1>Old records</h1>
        <p className="muted">
          The privacy policy on your site says how long each kind of record is kept. This page shows what is past its period. Nothing is deleted by itself: you get an email on the
          first of each month, and you delete here with your PIN.
        </p>
        <section className="card">
          <h2>{due.length ? 'Past their period now' : 'Nothing is past its period'}</h2>
          <table className="stack">
            <thead>
              <tr>
                <th>Records</th>
                <th>Kept</th>
                <th>Past the period</th>
                <th>Oldest</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id}>
                  <td>
                    <strong>{g.title}</strong>
                    <br />
                    <span className="muted">{g.note}</span>
                  </td>
                  <td data-label="Kept">{g.rule}</td>
                  <td data-label="Past the period">{g.count}</td>
                  <td data-label="Oldest">{g.oldest ? fmtDate(g.oldest) : ''}</td>
                  <td>{g.count > 0 && !sales && <DeleteOld group={g.id} count={g.count} own={own} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Deleting cannot be undone. If you need a record for a dispute or a tax question, save it first.</p>
        </section>
      </main>
    </>
  );
}
