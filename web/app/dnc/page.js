import Link from 'next/link';
import DncCheck from '@/components/DncCheck';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { fmtTime, sql } from '@/lib/db';
import { DIGITS, MAX_AGE_DAYS, dncSummary, dncTable } from '@/lib/dnc';
import { OPEN } from '@/lib/outcomes';
import { callAreaCodes, listAreas, OUTSIDE_LABEL } from '@/lib/areas';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Do Not Call' };

export default async function Dnc() {
  await requireAuth();
  const s = await dncSummary(OPEN);
  await dncTable();
  const listed = await sql`
    select l.id, l.business, l.phone, d.checked_at from leads l join dnc_checks d on d.phone = ${DIGITS}
    where d.listed order by d.checked_at desc, l.business limit 200`;
  const due = s.unchecked + s.stale;
  const dueAreas = s.byArea.filter((a) => a.due > 0);
  const areas = callAreaCodes();
  const outside = s.outside || [];
  const outsideTotal = outside.reduce((n, a) => n + a.n, 0);
  return (
    <>
      <Nav current="dnc" />
      <main id="main" tabIndex={-1}>
        <h1>Do Not Call check</h1>
        <p className="muted">
          Before a business is called or sent its first text, its number is checked against the National Do Not Call Registry. The check has to be repeated at least every{' '}
          {MAX_AGE_DAYS} days, so this page tells you when it is due. Our Do Not Call subscription covers only the area codes {listAreas(areas)}, so a number in any other area code
          is called and texted like any other lead, marked &ldquo;Outside area codes&rdquo;, with no registry check (see the bottom of this page); leads from the owner&rsquo;s own
          ad screenshots skip the check too.
        </p>

        <section className="card">
          <h2>Where your leads stand</h2>
          <div className="dnc-stats">
            <div>
              <b>{s.clear}</b>
              <span>checked, not on the list</span>
            </div>
            <div>
              <b>{s.listed}</b>
              <span>on the Do Not Call list</span>
            </div>
            <div className={due ? 'hot' : ''}>
              <b>{due}</b>
              <span>need a check before any contact</span>
            </div>
          </div>
          <p className="muted">
            {s.last ? `Last check: ${fmtTime(s.last)}.` : 'No check has been run yet.'}
            {dueAreas.length > 0 && <> Area codes that need a list: {dueAreas.map((a) => `${a.area} (${a.due} lead${a.due === 1 ? '' : 's'})`).join(', ')}.</>}
          </p>
        </section>

        <section className="card">
          <h2>Run the check</h2>
          <ol className="steps-plain">
            <li>
              Sign in at{' '}
              <a href="https://telemarketing.donotcall.gov" target="_blank" rel="noreferrer">
                telemarketing.donotcall.gov
              </a>{' '}
              (the registry&apos;s site for businesses). The first time, create a profile for the company and pick your area codes.
            </li>
            <li>Download the full list for each of our area codes ({listAreas(areas)}), as a text file.</li>
            <li>Choose those files here. It takes a few seconds per file.</li>
          </ol>
          <DncCheck />
        </section>

        <section className="card">
          <h2>What the check changes</h2>
          <ul className="steps-plain">
            <li>
              <b>On the list:</b> the Call button is removed and the first text is refused.
            </li>
            <li>
              <b>Not checked, or checked more than {MAX_AGE_DAYS} days ago:</b> the same, until the next check.
            </li>
            <li>
              <b>Two exceptions:</b> a business that answered the first text, and a business that texted you first, can still be answered.
            </li>
            <li>A number that told you to stop stays blocked whatever this check says.</li>
          </ul>
        </section>

        {listed.length > 0 && (
          <section className="card">
            <h2>Leads on the list ({listed.length})</h2>
            <ul className="list">
              {listed.map((l) => (
                <li key={l.id}>
                  <Link href={`/leads/${l.id}`}>
                    <span className="list-main">
                      <b>{l.business}</b>
                      <small>{l.phone}</small>
                    </span>
                    <span className="list-side">
                      <small>checked {fmtTime(l.checked_at)}</small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="card" id="outside">
          <h2>Numbers outside our area codes</h2>
          <p className="muted">
            Leads whose number is not in {listAreas(areas)} are in Call today like any other lead, marked &ldquo;{OUTSIDE_LABEL}&rdquo;. The Do Not Call list we pay for covers only{' '}
            {listAreas(areas)}, so these numbers are not checked. To check one of these area codes too, buy it on the registry and add it to the list (area-codes.json, or the
            CALL_AREA_CODES setting).
          </p>
          {outside.length === 0 ? (
            <p className="empty">No leads outside our area codes yet.</p>
          ) : (
            <>
              <p>
                <b>{outsideTotal}</b> lead{outsideTotal === 1 ? '' : 's'}, in {outside.length} area code{outside.length === 1 ? '' : 's'}.
              </p>
              <table className="area-table">
                <thead>
                  <tr>
                    <th scope="col">Area code</th>
                    <th scope="col">Leads</th>
                    <th scope="col">Still open</th>
                    <th scope="col">Newest</th>
                  </tr>
                </thead>
                <tbody>
                  {outside.map((a) => (
                    <tr key={a.area}>
                      <th scope="row">{a.area}</th>
                      <td className="num">{a.n}</td>
                      <td className="num">{a.open}</td>
                      <td className="muted">{fmtTime(a.latest)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">
                <Link href="/leads?status=outside">See these leads</Link>
              </p>
            </>
          )}
        </section>

        <p className="muted">
          Also here: <Link href="/records">Old records</Link>, the monthly check of what is past its keeping period.
        </p>
      </main>
    </>
  );
}
