import AskAI from '@/components/AskAI';
import CountUp from '@/components/CountUp';
import Link from 'next/link';
import Nav from '@/components/Nav';
import { funnelFor, rate, shares, STEPS, STOPS, stopsFor, WINDOWS } from '@/lib/results';
import { isOwner, requireAuth } from '@/lib/auth';
import { TZ, safe, sql, today } from '@/lib/db';
import { STATUSES } from '@/lib/outcomes';
import { seenLevel } from '@/lib/access';
import TextPipe from '@/components/TextPipe';
import { textSteps } from '@/lib/textSteps';
import { share } from '@/lib/textStepsRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Results' };
const money = (n) => `$${Number(n || 0).toFixed(2)}`;

/** @param {{ rows: any[], labels?: Record<string, string> }} props */
function Bars({ rows, labels }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <table className="bars">
      <tbody>
        {rows.map((r) => (
          <tr key={r.k}>
            <td>{labels?.[r.k] || r.k}</td>
            <td className="bar">
              <span style={{ width: `${(r.n / max) * 100}%` }} />
            </td>
            <td className="num">{r.n}</td>
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td className="muted">Nothing yet</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export default async function Report({ searchParams }) {
  const sp = await searchParams;
  await requireAuth();
  const owner = await isOwner();
  const t = today();
  // Results is about texts only (Thomas, 2026-12-11): the calling numbers and their four reads are gone.
  const statuses = await safe(sql`select status as k, count(*)::int as n from leads group by 1 order by 2 desc`, []);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  // Texting comes first (Thomas, 2026-12-11: texts, not calls, are the main way leads are worked).
  // A handful of counts, each on an indexed column, once per page load.
  const tday = sql`(t.created_at at time zone ${TZ})::date`;
  const textDays = await safe(
    sql`
    select to_char(d, 'Dy Mon DD') as k, count(*) filter (where dir = 'out')::int as n, count(*) filter (where dir = 'in')::int as r
    from (select ${tday} as d, t.direction as dir from texts t where t.created_at > now() - interval '15 days') x
    where d > ${t}::date - 14 group by d order by d desc`,
    [],
  );
  // One stretch of time at a time (30 days unless picked): the money, three headline numbers, then the six steps as bars.
  const [span, name] = WINDOWS.find(([d]) => String(d) === sp?.days) || WINDOWS[2];
  const within = String(name).toLowerCase();
  const f = await funnelFor(Number(span)).catch((e) => {
    console.error('Results not counted:', e.message);
    return null;
  });
  const stops = await stopsFor(Number(span)).catch((e) => {
    console.error('Where leads stop not counted:', e.message);
    return null;
  });
  // Where text conversations stop: for the owner and partners (it quotes real messages).
  const talk = owner || (await seenLevel()) !== 'sales' ? await textSteps(Number(span)) : null;
  const stopPct = stops ? shares(STOPS.map(([k]) => stops[k])) : [];
  const top = f ? Math.max(1, ...STEPS.map(([what]) => f[what])) : 1;
  const from = sql`(${t}::date - ${Number(span) - 1}::int)`;
  const [tx = {}] = await safe(
    sql`
    select (select count(*) from texts t where t.direction = 'out' and ${tday} >= ${from})::int as sent,
           (select count(*) from texts t where t.direction = 'in' and ${tday} >= ${from})::int as received,
           (select count(*) from text_consents c where (c.asked_at at time zone ${TZ})::date >= ${from})::int as first,
           (select count(*) from text_consents c where (c.asked_at at time zone ${TZ})::date >= ${from}
              and (c.yes_at is not null or exists (select 1 from texts t where t.phone = c.phone and t.direction = 'in' and t.created_at > c.asked_at)))::int as answered,
           (select count(distinct t.lead_id) from texts t where t.direction = 'in' and t.lead_id is not null and ${tday} >= ${from})::int as talking,
           (select count(*) from text_optouts o where (o.created_at at time zone ${TZ})::date >= ${from})::int as stopped,
           (select count(*) from lead_tags g where g.tag = 'ai-order-link-sent' and (g.created_at at time zone ${TZ})::date >= ${from})::int as links`,
    [],
  );
  // The same statuses as everywhere else, without the calling word.
  const standing = { ...STATUSES, callback: 'Follow up' };

  return (
    <>
      <Nav current="report" />
      <main id="main" tabIndex={-1}>
        <div className="rs-top">
          <div>
            <h1>Results</h1>
            <p className="muted">From a lead found to a paid order. Tap a number to see who it is.</p>
          </div>
          <div className="rs-tools">
            {owner && <AskAI />}
            <nav className="rs-range" aria-label="Days shown">
              {WINDOWS.map(([d, label]) => (
                <Link
                  key={d}
                  href={d === 30 ? '/report' : `/report?days=${d}`}
                  scroll={false}
                  className={d === span ? 'on' : undefined}
                  aria-current={d === span ? 'true' : undefined}
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
        {!f ? (
          <p className="notice">These numbers could not be read just now. Reload the page.</p>
        ) : (
          <>
            <div className="rs-hero">
              <Link href={`/report/list?what=paid&days=${span}`} className="rs-money">
                <span>Money taken in</span>
                <b>{money(f.revenue)}</b>
                <small>
                  {within} · {f.paid} paid {f.paid === 1 ? 'order' : 'orders'}
                  {f.tax > 0 ? ` · plus ${money(f.tax)} ${f.taxName} collected, owed to Tempe` : ''}
                </small>
              </Link>
              <div className="rs-kpi">
                <span>Leads found</span>
                <CountUp value={f.found} />
                <small>{within}</small>
              </div>
              <div className="rs-kpi">
                <span>Said yes to texts</span>
                <CountUp value={f.yes} />
                <small>{rate(f.yes, f.contacted)} of those contacted</small>
              </div>
              <div className="rs-kpi">
                <span>Paid orders</span>
                <CountUp value={f.paid} />
                <small>{rate(f.paid, f.contacted)} of those contacted</small>
              </div>
            </div>
            <section className="rs-funnel">
              <h3>From lead to paid order</h3>
              <p className="muted">
                Leads found is how many new leads came in. The steps after it follow the leads you contacted in this period, so each step is part of the one above.
              </p>
              <ol>
                {STEPS.map(([what, label], i) => (
                  <li key={what}>
                    <span className="rs-n">{i + 1}</span>
                    <div className="rs-main">
                      <b>{label}</b>
                      <span className="rs-bar">
                        <i style={{ width: `${Math.max(1.5, (f[what] / top) * 100)}%` }} />
                      </span>
                    </div>
                    <span className="rs-rate">
                      {i > 1 && (
                        <>
                          {rate(f[what], f[STEPS[i - 1][0]])}
                          <small>of the step before</small>
                        </>
                      )}
                    </span>
                    <Link href={`/report/list?what=${what}&days=${span}`} className="funnel-n" aria-label={`${label}: ${f[what]}. See who.`}>
                      {f[what]}
                    </Link>
                  </li>
                ))}
              </ol>
              <p className="muted">
                <Link href={`/report/list?what=other&days=${span}`}>
                  {f.other} other order{f.other === 1 ? '' : 's'} ({f.otherPaid} paid)
                </Link>{' '}
                from the website or from leads that never texted back. They are not in the steps above, but their money is in the total.
              </p>
            </section>
          </>
        )}
        {stops && (
          <section className="rs-funnel rs-stops">
            <h3>Where leads stop</h3>
            <p className="muted">
              The {stops.total} {stops.total === 1 ? 'lead' : 'leads'} found {within}, each counted once at the furthest step it has reached so far. The percents add up to 100.
            </p>
            {stops.total > 0 && (
              <div className="rs-stack" aria-hidden="true">
                {STOPS.map(([k], i) => (stops[k] ? <i key={k} className={`s-${k}`} style={{ flexGrow: stops[k] }} title={`${STOPS[i][1]}: ${stopPct[i]}%`} /> : null))}
              </div>
            )}
            <ol>
              {STOPS.map(([k, label, means], i) => (
                <li key={k}>
                  <span className={`rs-n s-${k}`}>{i + 1}</span>
                  <div className="rs-main">
                    <b>{label}</b>
                    <small className="muted">{means}</small>
                  </div>
                  <span className="rs-rate">
                    {stopPct[i]}%<small>of leads found</small>
                  </span>
                  <Link href={`/report/list?what=stop-${k}&days=${span}`} className="funnel-n" aria-label={`Stopped at ${label}: ${stops[k]}. See who.`}>
                    {stops[k]}
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        )}
        {talk && (
          <section className="rs-funnel rs-talk">
            <h3>Where text conversations stop</h3>
            <p className="muted">
              The {talk.texted} {talk.texted === 1 ? 'lead' : 'leads'} first texted {within}. Our texts are numbered in the order each lead got them, nudges left out. Under each is
              the newest message sent at that place. The pipe is as tall as the leads still in the conversation, and the red clamp is where the most conversations ended.
            </p>
            {talk.texted > 0 && <TextPipe talk={talk} />}
            <ol>
              {talk.rows.map((r, i) => (
                <li key={r.key} className={talk.worst === r.key ? 'worst' : undefined}>
                  <span className="rs-n">{i + 1}</span>
                  <div className="rs-main">
                    <b>{r.label}</b>
                    {r.sample ? <q className="rs-said">{r.sample}</q> : <small className="muted">No text sent at this place yet</small>}
                    <small className="muted">
                      {r.reached} got it · {r.answered} answered it ({share(r.answered, r.reached)})
                    </small>
                  </div>
                  <span className="rs-rate">
                    {share(r.stopped, talk.texted)}
                    <small>ended here</small>
                  </span>
                  <b className="funnel-n">{r.stopped}</b>
                </li>
              ))}
              <li>
                <span className="rs-n">$</span>
                <div className="rs-main">
                  <b>Pay link</b>
                  <small className="muted">The text with the price and the link to pay</small>
                  <small className="muted">
                    {talk.pay.links} got it · {talk.pay.paid} paid ({share(talk.pay.paid, talk.pay.links)})
                  </small>
                </div>
                <span className="rs-rate">
                  {share(talk.pay.waiting, talk.texted)}
                  <small>ended here</small>
                </span>
                <b className="funnel-n">{talk.pay.waiting}</b>
              </li>
            </ol>
            <h3>Nudges</h3>
            <p className="muted">The two follow-ups the bot sends by itself when a lead goes quiet. They are not counted as numbered texts above.</p>
            <ol>
              {talk.nudges.map((n, i) => (
                <li key={n.kind}>
                  <span className="rs-n">{i + 1}</span>
                  <div className="rs-main">
                    <b>{n.label}</b>
                    {n.sample ? <q className="rs-said">{n.sample}</q> : <small className="muted">None sent to these leads yet</small>}
                    <small className="muted">
                      {n.when} · {n.sent} sent · {n.answered} answered after it
                    </small>
                  </div>
                  <span className="rs-rate">
                    {share(n.answered, n.sent)}
                    <small>answered after it</small>
                  </span>
                  <b className="funnel-n">{n.sent}</b>
                </li>
              ))}
            </ol>
          </section>
        )}
        <h3 className="sub">Texting</h3>
        <div className="tiles">
          <div>
            <CountUp value={tx.first || 0} />
            <span>first texts sent, {within}</span>
          </div>
          <div>
            <CountUp value={tx.answered || 0} />
            <span>answered{tx.first ? ` (${pct(tx.answered, tx.first)} of first texts)` : ''}</span>
          </div>
          <div>
            <CountUp value={tx.talking || 0} />
            <span>businesses texting back, {within}</span>
          </div>
          <div>
            <CountUp value={tx.links || 0} />
            <span>pay links sent{tx.answered ? ` (${pct(tx.links, tx.answered)} of answered)` : ''}</span>
          </div>
          <div>
            <CountUp value={tx.stopped || 0} />
            <span>asked to stop{tx.first ? ` (${pct(tx.stopped, tx.first)} of first texts)` : ''}</span>
          </div>
          <div>
            <b>
              {tx.sent || 0} / {tx.received || 0}
            </b>
            <span>texts sent / received, {within}</span>
          </div>
        </div>
        <div className="cols">
          <section>
            <h3>Texts sent per day, last 14 days</h3>
            <Bars rows={textDays} />
          </section>
          <section>
            <h3>Replies per day, last 14 days</h3>
            <Bars rows={textDays.map((/** @type {{ k: string, r: number }} */ d) => ({ k: d.k, n: d.r }))} />
          </section>
        </div>
        <section>
          <h3>Where every lead stands</h3>
          <Bars rows={statuses} labels={standing} />
        </section>
      </main>
    </>
  );
}
