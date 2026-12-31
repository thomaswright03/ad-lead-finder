import Link from 'next/link';
import { partnerAway, salesAway } from '@/lib/access';
import DncCheck from '@/components/DncCheck';
import Nav from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { fmtDate, fmtTime, sql } from '@/lib/db';
import { DIGITS, MAX_AGE_DAYS, dncSummary, dncTable, savedList } from '@/lib/dnc';
import { OPEN } from '@/lib/outcomes';
import { callAreaCodes, listAreas, OUTSIDE_LABEL } from '@/lib/areas';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Do Not Call' };

export default async function Dnc() {
  await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  await partnerAway();
  const s = await dncSummary(OPEN);
  const list = await savedList();
  const first = list[0];
  const listNumbers = list.reduce((n, a) => n + a.numbers, 0);
  const ageDays = first ? Math.floor((Date.now() - new Date(first.list_date).getTime()) / 86400000) : 0;
  const goodUntil = first ? new Date(new Date(first.list_date).getTime() + MAX_AGE_DAYS * 86400000) : null;
  const old = first && ageDays > MAX_AGE_DAYS;
  await dncTable();
  const listed = await sql`
    select l.id, l.ref, l.business, l.phone, d.checked_at from leads l join dnc_checks d on d.phone = ${DIGITS}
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
          Before a business is called or sent its first text, its number is checked against the National Do Not Call Registry. The list you import stays in place until you import
          the next one, and new leads are checked against it as they come in. The law wants a fresh download at least every {MAX_AGE_DAYS} days, so this page tells you when it is
          due. Our Do Not Call subscription covers only the area codes {listAreas(areas)}, so a number in any other area code is called and texted like any other lead, marked
          &ldquo;Outside area codes&rdquo;, with no registry check (see the bottom of this page); leads from the owner&rsquo;s own ad screenshots skip the check too.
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

        <section className="card" id="list">
          <h2>List in place</h2>
          {!first ? (
            <p className="empty">No list imported yet. Import one below; it stays here until you import the next one.</p>
          ) : (
            <>
              <p>
                <b>{first.file_name || 'Registry download'}</b>, downloaded {fmtDate(first.list_date)} ({ageDays === 0 ? 'today' : `${ageDays} day${ageDays === 1 ? '' : 's'} ago`}
                ). Area code{list.length === 1 ? '' : 's'} {list.map((a) => a.area).join(', ')}: {listNumbers.toLocaleString('en-US')} registry numbers. Imported{' '}
                {fmtTime(first.imported_at)}
                {first.imported_by ? ` by ${first.imported_by}` : ''}.
              </p>
              <p className={old ? 'notice' : 'muted'}>
                {old ? (
                  <>
                    This list is more than {MAX_AGE_DAYS} days old, so the law no longer lets you rely on it: every lead in these area codes needs a check before any contact.
                    Download a fresh list and import it to replace this one.
                  </>
                ) : (
                  <>
                    It stays in place until you import a new list, and every lead found meanwhile is checked against it as soon as it is saved. The law wants a fresh download at
                    least every {MAX_AGE_DAYS} days: replace it by {fmtDate(goodUntil)}.
                  </>
                )}
              </p>
            </>
          )}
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
            <li>Choose those files here. It takes a few seconds per file. They replace the list in place.</li>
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
                  <Link prefetch={false} href={`/leads/${l.ref}`}>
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
                <Link prefetch={false} href="/leads?status=outside">
                  See these leads
                </Link>
              </p>
            </>
          )}
        </section>

        <p className="muted">
          Also here:{' '}
          <Link prefetch={false} href="/records">
            Old records
          </Link>
          , the monthly check of what is past its keeping period.
        </p>
      </main>
    </>
  );
}
