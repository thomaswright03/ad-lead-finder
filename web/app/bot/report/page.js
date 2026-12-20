import Link from 'next/link';
import { salesAway } from '@/lib/access';
import Nav from '@/components/Nav';
import { runDailyNow } from '@/lib/actions';
import { requireAuth } from '@/lib/auth';
import { botTables } from '@/lib/bot';
import { sql } from '@/lib/db';
import { mailOn } from '@/lib/mail';
import { tenDigits } from '@/lib/twilio';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bot report' };

const convo = (phone) => (tenDigits(phone) ? `/texts?c=${tenDigits(phone)}` : '/texts');

// The daily report: the day's numbers, who is waiting on you, the safety checks, and the AI's read.
export default async function Report({ searchParams }) {
  await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  await botTables();
  const sp = await searchParams;
  const days = (await sql`select to_char(day, 'YYYY-MM-DD') as day from bot_reports order by day desc limit 14`).map((r) => r.day);
  const day = days.includes(sp.day) ? sp.day : days[0];
  const [row] = day ? await sql`select data from bot_reports where day = ${day}` : [];
  const d = row?.data;
  const phones = d
    ? new Map(
        (await sql`select id, phone from leads where id in ${sql([0, ...d.conversations.map((c) => c.lead_id), ...d.needsPerson.map((n) => n.lead_id)])}`).map((l) => [
          String(l.id),
          l.phone,
        ]),
      )
    : new Map();
  const link = (id) => convo(phones.get(String(id)));

  return (
    <>
      <Nav current="botreport" />
      <main id="main" tabIndex={-1}>
        <p>
          <Link prefetch={false} href="/report">
            ‹ Results
          </Link>{' '}
          ·{' '}
          <Link prefetch={false} href="/bot">
            The bot
          </Link>
        </p>
        <h1>Daily bot report</h1>
        <p className="muted">
          Built each morning for the day before (the bot runs hourly, 8 AM to 7 PM).{' '}
          {mailOn() ? 'It is also emailed to the owner.' : 'It is not emailed yet: email is not set up (see Settings).'}
        </p>
        <form action={runDailyNow} className="row quiet">
          <span className="muted">{days.length ? `Showing ${d.label}.` : 'No report yet. The first one arrives tomorrow morning.'}</span>
          <button className="link">Run yesterday’s checks now</button>
        </form>
        {days.length > 1 && (
          <p className="daylinks">
            {days.map((x) => (
              <Link prefetch={false} key={x} href={`/bot/report?day=${x}`} className={x === day ? 'on' : ''}>
                {x.slice(5)}
              </Link>
            ))}
          </p>
        )}

        {d && (
          <>
            {d.review?.summary && (
              <section className="card">
                <h3>The day in brief</h3>
                <p>{d.review.summary}</p>
              </section>
            )}

            <section className="card">
              <h3>Numbers</h3>
              <div className="tiles">
                <div>
                  <b>{d.counts.botTexts}</b>
                  <span>bot texts</span>
                </div>
                <div>
                  <b>{d.counts.firstTexts}</b>
                  <span>first texts</span>
                </div>
                <div>
                  <b>{d.counts.nudges}</b>
                  <span>nudges</span>
                </div>
                <div>
                  <b>{d.counts.replies}</b>
                  <span>replies</span>
                </div>
                <div>
                  <b>{d.counts.yourTexts}</b>
                  <span>texts by you</span>
                </div>
                <div>
                  <b>{d.counts.stops}</b>
                  <span>stop requests</span>
                </div>
                <div>
                  <b>{d.counts.handedOver}</b>
                  <span>handed to you</span>
                </div>
                <div>
                  <b>{d.counts.orders}</b>
                  <span>orders</span>
                </div>
              </div>
              <p className="muted">
                Last 30 days: {d.funnel.reached} texted, {d.funnel.responded} replied, {d.funnel.ordered} ordered.
              </p>
            </section>

            <section className="card">
              <h3>Leads waiting on you ({d.needsPerson.length})</h3>
              {!d.needsPerson.length && <p className="muted">Nobody.</p>}
              <ul className="checks">
                {d.needsPerson.map((n) => (
                  <li key={n.lead_id}>
                    <Link prefetch={false} href={link(n.lead_id)}>
                      <b>{n.business}</b>
                    </Link>{' '}
                    {n.tags.map((t) => (
                      <span key={t} className="tag warn">
                        {t}
                      </span>
                    ))}
                    {n.why && <div className="muted">{n.why}</div>}
                  </li>
                ))}
              </ul>
            </section>

            <section className="card">
              <h3>Safety checks</h3>
              <ul className="checks">
                {d.checks.map((k) => (
                  <li key={k.id} className={k.skipped ? 'skip' : k.ok ? 'ok' : 'bad'}>
                    <b>
                      {k.skipped ? '–' : k.ok ? '✓' : '!'} {k.title}
                    </b>
                    <div className="muted">{k.skipped ? 'Not run: there was no AI review for this day.' : k.ok ? k.pass : null}</div>
                    {k.findings.map((f, i) => (
                      <div key={i} className="finding">
                        {f.lead_id ? (
                          <Link prefetch={false} href={link(f.lead_id)}>
                            {f.business}
                          </Link>
                        ) : (
                          f.business
                        )}
                        {f.when ? ` at ${f.when}` : ''}: {f.what}
                        {f.quote && <q>{f.quote}</q>}
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            </section>

            {d.review?.improve?.length > 0 && (
              <section className="card">
                <h3>What to improve</h3>
                <ul className="checks">
                  {d.review.improve.map((x, i) => (
                    <li key={i}>
                      <b>{x.problem}</b>
                      <div className="muted">
                        {x.leads || 1} conversation{x.leads === 1 ? '' : 's'}. Fix: {x.fix}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {d.review?.went_well?.length > 0 && (
              <section className="card">
                <h3>What went well</h3>
                <ul className="checks">
                  {d.review.went_well.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </section>
            )}

            <section className="card">
              <h3>Every conversation ({d.conversations.length})</h3>
              {!d.conversations.length && <p className="muted">No texts that day.</p>}
              <ul className="checks">
                {d.conversations.map((v) => (
                  <li key={v.lead_id}>
                    {v.grade && <span className={`grade g-${v.grade}`}>{v.grade}</span>}{' '}
                    <Link prefetch={false} href={link(v.lead_id)}>
                      <b>{v.business}</b>
                    </Link>{' '}
                    <span className="muted">
                      {v.texts} text{v.texts === 1 ? '' : 's'}
                    </span>
                    <div className="muted">{v.why || v.last}</div>
                  </li>
                ))}
              </ul>
              {!d.review && <p className="muted">No grades: the AI review did not run for this day.</p>}
            </section>
          </>
        )}
      </main>
    </>
  );
}
