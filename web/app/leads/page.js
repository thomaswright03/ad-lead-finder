import Link from 'next/link';
import { partnerAway, salesAway, seenLevel } from '@/lib/access';
import { lockedSql } from '@/lib/closer';
import SpanishMark from '@/components/SpanishMark';
import Nav from '@/components/Nav';
import { mayCallAfterHours, requireAuth, who } from '@/lib/auth';
import LeadTime from '@/components/LeadTime';
import { AFTER_HOURS_LABEL, leadClock } from '@/lib/leadTime';
import { heldBy } from '@/lib/holds';
import { fmtDate, fmtTime, leadCols, safe, sql } from '@/lib/db';
import { OPEN, STATUSES } from '@/lib/outcomes';
import { nameKey } from '@/lib/payoutRules';
import { leadsAt } from '@/lib/pipeline';
import { STEP_NAMES } from '@/lib/pipelineWords';
import { OUTSIDE_LABEL } from '@/lib/areas';
import { dncDueSql, dncTable, listedSql, outsideAreaSql } from '@/lib/dnc';
import { logged } from '@/lib/log';
import Who from '@/components/Who';
import TypeSearch from '@/components/TypeSearch';

// An empty cell says so (read as "none"), instead of looking like a missing value.
const DASH = <span aria-label="none">—</span>;

export const dynamic = 'force-dynamic';
export const metadata = { title: 'All leads' };
const PER_PAGE = 100;

export default async function Leads({ searchParams }) {
  await requireAuth();
  await salesAway(); // not a salesperson's page (Thomas, 2026-12-11)
  await partnerAway();
  const me = await who();
  const sp = await searchParams;
  // "outside" is not a status: it is every lead whose number is outside the area codes we call.
  const outsideOnly = sp.status === 'outside';
  const status = STATUSES[sp.status] || outsideOnly ? sp.status : '';
  await dncTable().catch(logged('leads: dncTable()', null));
  const q = String(sp.q || '')
    .trim()
    .slice(0, 100);
  // The Find leads stop on the pipeline strip opens this page showing only what was found today.
  const step = sp.step === 'new' ? 'new' : '';
  const atStep = step ? await leadsAt(step) : null;
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const where = sql`
    where ${outsideOnly ? outsideAreaSql() : status ? sql`l.status = ${status}` : sql`true`}
      and ${atStep ? sql`l.id in ${sql(atStep.length ? atStep : [0])}` : sql`true`}
      and ${(await seenLevel()) === 'owner' ? sql`true` : sql`not ${lockedSql()}`}
      and ${q ? sql`(l.business ilike ${like} or l.phone ilike ${like} or l.city ilike ${like} or l.trade ilike ${like})` : sql`true`}`;
  const [{ n: total } = { n: 0 }] = await safe(sql`select count(*)::int as n from leads l ${where}`, []);
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page, 10) || 1));
  const cols = sql.unsafe(await leadCols());
  const leads = await safe(
    sql`
    select ${cols}, l.kind = 'call' and ${outsideAreaSql()} as outside,
           (l.kind = 'call' and l.status <> 'do_not_call' and not ${dncDueSql()} and not ${listedSql()}) as callable
    from leads l ${where}
    order by l.found_at desc, l.id desc limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`,
    [],
  );
  const first = total ? (page - 1) * PER_PAGE + 1 : 0;
  const last = (page - 1) * PER_PAGE + leads.length;
  // Every link keeps the search, the status and the step, so paging never loses a filter.
  const href = (p) => `/leads?${new URLSearchParams(Object.entries({ q, status, step, page: p > 1 ? String(p) : '' }).filter(([, v]) => v))}`;
  const n = (x) => x.toLocaleString('en-US');
  // Each lead's own clock and After hours mark (lib/leadTime.js). A salesperson's phone numbers for
  // after-hours leads are not a tap to call; the owner's and partners' still are (Thomas, 2026-12-11).
  const mayLate = await mayCallAfterHours().catch(logged('leads: mayCallAfterHours()', false));
  const clocks = new Map(leads.map((l) => [l.id, l.status === 'do_not_call' ? null : leadClock(l.phone)]));
  const late = (/** @type {any} */ l) => Boolean(clocks.get(l.id)?.afterHours);
  const Star = (/** @type {{ l: any }} */ { l }) => (late(l) ? <span className="after-hours-star" role="img" aria-label={AFTER_HOURS_LABEL} /> : null);
  const Clock = (/** @type {{ l: any }} */ { l }) => {
    const c = clocks.get(l.id);
    return c ? <LeadTime zone={c.zone} first={`${c.time} ${c.abbr}`} late={c.afterHours} why={c.why} short /> : null;
  };

  return (
    <>
      <Nav current={step || 'leads'} />
      <main id="main" tabIndex={-1} className="wide">
        <h1>All leads</h1>
        {step && (
          <p className="stepfilter">
            <span>
              Pipeline step: <b>{STEP_NAMES[step]}</b>
            </span>
            <Link prefetch={false} href="/leads">
              Show all
            </Link>
          </p>
        )}
        <form className="row filter">
          {step && <input type="hidden" name="step" value={step} />}
          <label htmlFor="lead-search" className="sr-only">
            Search leads
          </label>
          <input id="lead-search" name="q" type="search" className="grow" placeholder="Search by business, phone or city" defaultValue={q} />
          <TypeSearch />
          <label htmlFor="lead-status" className="sr-only">
            Status
          </label>
          <select id="lead-status" name="status" defaultValue={status}>
            <option value="">Any status</option>
            {Object.entries(STATUSES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="outside">{OUTSIDE_LABEL}</option>
          </select>
          <button className="btn primary">Search</button>
          {(q || status) && (
            <Link prefetch={false} href={step ? `/leads?step=${step}` : '/leads'} className="btn">
              Clear
            </Link>
          )}
        </form>
        <p className="muted" aria-live="polite">
          {total ? (
            <>
              Showing {n(first)}–{n(last)} of {n(total)} lead{total === 1 ? '' : 's'}
            </>
          ) : (
            'No leads match.'
          )}
        </p>
        {/* A phone gets a list of cards (one per lead); a wider screen gets the full table. */}
        <ul className="list lead-cards">
          {leads.map((l) => (
            <li key={l.id} className={late(l) ? 'after-hours' : undefined}>
              <div className="lead-card-row">
                <Link prefetch={false} href={`/leads/${l.ref}`} className="list-main">
                  <b>
                    {l.business}
                    <SpanishMark lead={l} />
                    <Star l={l} />
                  </b>
                  <small>{[l.trade, l.city].filter(Boolean).join(', ') || ' '}</small>
                </Link>
                <span className="list-side">
                  {takenFrom(l, me) && (
                    <span className="pill busy">
                      Taken by <Who name={takenFrom(l, me)} />
                    </span>
                  )}
                  {l.outside ? <span className="pill outside">{OUTSIDE_LABEL}</span> : <span className={`pill s-${l.status}`}>{STATUSES[l.status] || l.status}</span>}
                  {l.next_follow_up && <small>follow up {fmtDate(l.next_follow_up)}</small>}
                </span>
              </div>
              <div className="lead-card-foot">
                <Phone lead={l} taken={takenFrom(l, me)} late={late(l) && !mayLate} />
                <Clock l={l} />
              </div>
            </li>
          ))}
        </ul>
        <div className="scroll lead-table">
          <table>
            <thead>
              <tr>
                <th>Business</th>
                <th>Phone</th>
                <th>Lead&apos;s time</th>
                <th>Trade, city</th>
                <th>Status</th>
                <th>Tries</th>
                <th>Last contact</th>
                <th>Follow up</th>
                <th>Found</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className={late(l) ? 'after-hours' : undefined}>
                  <td>
                    <Link prefetch={false} href={`/leads/${l.ref}`}>
                      {l.business}
                    </Link>
                    <SpanishMark lead={l} />
                    <Star l={l} />
                  </td>
                  <td className="nowrap">{l.phone || <span className="muted">no phone</span>}</td>
                  <td className="nowrap">{clocks.get(l.id) ? <Clock l={l} /> : DASH}</td>
                  <td className="muted">{[l.trade, l.city].filter(Boolean).join(', ') || DASH}</td>
                  <td>
                    {takenFrom(l, me) && (
                      <span className="pill busy">
                        Taken by <Who name={takenFrom(l, me)} />
                      </span>
                    )}{' '}
                    {l.outside ? (
                      <span className="pill outside" title={OUTSIDE_LABEL}>
                        {OUTSIDE_LABEL}
                      </span>
                    ) : (
                      <span className={`pill s-${l.status}`}>{STATUSES[l.status] || l.status}</span>
                    )}
                  </td>
                  <td>{l.attempts}</td>
                  <td className="muted">{fmtTime(l.last_contacted_at) || DASH}</td>
                  <td className="muted">{fmtDate(l.next_follow_up) || DASH}</td>
                  <td className="muted">{fmtTime(l.found_at) || DASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <nav className="pager" aria-label="Pages of leads">
            {page > 1 ? (
              <Link prefetch={false} href={href(1)}>
                « First
              </Link>
            ) : (
              <span>« First</span>
            )}
            {page > 1 ? (
              <Link prefetch={false} href={href(page - 1)} rel="prev">
                ‹ Newer
              </Link>
            ) : (
              <span>‹ Newer</span>
            )}
            <b>
              Page {n(page)} of {n(pages)}
            </b>
            {page < pages ? (
              <Link prefetch={false} href={href(page + 1)} rel="next">
                Older ›
              </Link>
            ) : (
              <span>Older ›</span>
            )}
            {page < pages ? (
              <Link prefetch={false} href={href(pages)}>
                Last »
              </Link>
            ) : (
              <span>Last »</span>
            )}
          </nav>
        )}
      </main>
    </>
  );
}

/**
 * Who has this lead instead of `me`: someone with it open in Call today right now, or its owner
 * (their callbacks). Its number is then not a tap to call, so it is never phoned twice (Thomas, 2026-12-10).
 * @param {any} lead @param {string} me
 */
function takenFrom(lead, me) {
  const held = heldBy(lead, me);
  if (held) return held;
  return lead.owner && OPEN.includes(lead.status) && nameKey(lead.owner) !== nameKey(me) ? lead.owner : null;
}

/**
 * The phone number on one line: a tap to call when the lead may be called now (the same rules as
 * the lead card: not outside our area codes, checked against the Do Not Call list in the last 31
 * days and not on it, not marked Do not contact, and for a salesperson not after hours where the
 * business is), plain text when it may not.
 */
/** @param {{ lead: any, taken: string | null, late?: boolean }} props */
function Phone({ lead, taken, late = false }) {
  if (!lead.phone) return <span className="lead-card-phone muted">No phone number</span>;
  return lead.callable && !taken && !late ? (
    <a className="lead-card-phone" href={`tel:+1${lead.phone.replace(/\D/g, '').slice(-10)}`}>
      {lead.phone}
    </a>
  ) : (
    <span className="lead-card-phone muted">{lead.phone}</span>
  );
}
