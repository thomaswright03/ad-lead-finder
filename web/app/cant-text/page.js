import Link from 'next/link';
import { partnerAway, salesAway } from '@/lib/access';
import Nav from '@/components/Nav';
import SpanishMark from '@/components/SpanishMark';
import { requireAuth } from '@/lib/auth';
import { fmtDate, safe, sql } from '@/lib/db';
import { DIGITS, listedSql } from '@/lib/dnc';
import { cantTextSql, lineSaid } from '@/lib/lineCheck';
import { OPEN, STATUSES } from '@/lib/outcomes';
import { knownSql } from '@/lib/closer';
import { failWhy } from '@/lib/textStatus';

export const dynamic = 'force-dynamic';
export const metadata = { title: "Can't text" };

// Open call leads whose number texts cannot reach: a landline, an office internet phone, or a text
// that bounced. They are kept out of Call today (Thomas, 2026-12-12: "Numbers that can't be texted
// should not be in the call/text queue") and listed here so they are not lost: putting a cell number
// in a lead's details (Edit details on its page) sends it back to Call today. Owner and partners,
// like No phone. Read only when the page is opened (lib/Live.js does not re-read it).
export default async function CantText() {
  await requireAuth();
  await salesAway();
  await partnerAway();
  const leads = await safe(
    sql`
    select l.id, l.ref, l.business, l.phone, l.trade, l.city, l.status, l.found_at, left(l.post_text, 300) as post_text,
      b.code as bad_code, k.line_type, k.carrier
    from leads l
    left join text_bad_numbers b on b.phone = ${DIGITS}
    left join line_checks k on k.phone = ${DIGITS}
    where l.kind = 'call' and l.status in ${sql(OPEN)} and ${cantTextSql()} and not ${listedSql()} and not ${knownSql()}
    order by l.found_at desc
    limit 200`,
    [],
  );
  return (
    <>
      <Nav current="cant" />
      <main id="main" tabIndex={-1}>
        <h1>Can&apos;t text</h1>
        <p className="muted">
          Texts can&apos;t reach these numbers (a landline, an office internet phone, or a text to it bounced), so they are kept out of Call today. If you get a cell number for
          one, put it in the lead&apos;s details and the lead goes back to Call today once the line check says cell phone (within the hour).
        </p>
        {leads.length === 0 ? (
          <p className="empty">No open leads with a number texts can&apos;t reach.</p>
        ) : (
          <>
            <p className="muted">
              {leads.length === 200 ? 'The newest 200' : leads.length} lead{leads.length === 1 ? '' : 's'}.
            </p>
            <ul className="list">
              {leads.map((/** @type {Record<string, any>} */ l) => {
                const why = l.bad_code ? failWhy(l.bad_code) || 'texts to it are not delivered' : lineSaid(l.line_type, l.carrier);
                return (
                  <li key={l.id}>
                    <Link prefetch={false} href={`/leads/${l.ref}`}>
                      <span className="list-main">
                        <b>
                          {l.business}
                          <SpanishMark lead={l} />
                        </b>
                        <small>{[l.phone, l.trade, l.city].filter(Boolean).join(' · ')}</small>
                      </span>
                      <span className="list-side">
                        {why && <small>{why}</small>}
                        <small>found {fmtDate(l.found_at)}</small>
                        <span className={`pill s-${l.status}`}>{/** @type {Record<string, string>} */ (STATUSES)[l.status]}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </main>
    </>
  );
}
