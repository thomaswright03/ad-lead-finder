import Link from 'next/link';
import { ViewTransition } from 'react';
import { cookies } from 'next/headers';
import { logout } from '@/lib/actions';
import { isOwner, session } from '@/lib/auth';
import { stopViewAction } from '@/lib/viewActions';
import { safe, sql, today } from '@/lib/db';
import { dncTable } from '@/lib/dnc';
import { OPEN } from '@/lib/outcomes';
import { pipelineCounts } from '@/lib/pipeline';
import { menuStops, stops, WHO } from '@/lib/pipelineWords';
import { BOTTLENECK, GOALS, HELP, hiddenSteps, LEADERSHIP, placeOf, PROFILE, RESULTS, SETTINGS, tabsFor, WORK } from '@/lib/steps';
import { tourKey, tourState } from '@/lib/tour';
import { tourFor, tourHome, welcomeFor } from '@/lib/tourWords';
import { watchNow } from '@/lib/watchdog';
import { after } from 'next/server';
import { seenLevel } from '@/lib/access';
import { lockedSql } from '@/lib/closer';
import { notCaredFor } from '@/lib/tags';
import SideShell from './SideShell';
import ThemeToggle from './ThemeToggle';
import Tour from './Tour';
import Who from './Who';

// The bar beside the step you are on, and the one under its tab. Each has one name on every page, so
// on a page change it slides from the old place to the new one ("glide" in app/revamp.css).
/** @param {{ name: string, className: string }} props */
const Glide = ({ name, className }) => (
  <ViewTransition name={name} share="glide" default="none">
    <span className={className} />
  </ViewTransition>
);

// The menu. On the left, the pipeline steps in order with what is at each one now (First text,
// Order by text and Pay as one Messages place, each stage still counted on its own line), then
// Results. Across the top, the step you are in and its tabs: every older page is a tab of a step
// (lib/steps.js). `current` is the tab key of the page being shown.
/** @param {{ current: string, wide?: boolean, stage?: string }} props `stage`: the Messages stage being shown (waiting, talking or pay). */
export default async function Nav({ current, wide, stage = '' }) {
  // Shown for the person being viewed, when the owner is looking at the app as one of their people.
  const seen = await session();
  const [owner, name] = [await isOwner(), seen?.name || ''];
  // A salesperson sees only their own part of the pipeline (Thomas, 2026-12-11): no Find leads or
  // Flyer made, the counts of their own leads only, and fewer tabs (lib/steps.js tabsFor).
  const level = owner ? 'owner' : await seenLevel();
  const sales = level === 'sales';
  const mine = sales ? name : '';
  await dncTable().catch((e) => console.error('Do Not Call table not ready:', e.message));
  // While the app is in use, check at most every 30 minutes for failed or missed scheduled runs.
  after(watchNow);
  const counts = await pipelineCounts({ owner, name, mine });
  // First text, Order by text and Pay show as one Messages place, with each stage's number under it.
  const list = menuStops(stops(counts, { owner, sales }).filter((s) => !hiddenSteps(level).includes(s.key)));
  const [{ n: noPhone } = { n: 0 }] = await safe(
    sql`
    select count(*)::int as n from leads
    where kind = 'message' and status in ${sql(OPEN)} and (next_follow_up is null or next_follow_up <= ${today()})`,
    [],
  );
  const [{ n: unread } = { n: 0 }] = await safe(
    mine
      ? sql`select count(*)::int as n from texts t join leads l on l.id = t.lead_id
            where t.direction = 'in' and not t.seen and lower(trim(l.owner)) = lower(trim(${mine}))`
      : owner
        ? sql`select count(*)::int as n from texts where direction = 'in' and not seen`
        : sql`select count(*)::int as n from texts t left join leads l on l.id = t.lead_id
              where t.direction = 'in' and not t.seen and (l.id is null or not ${lockedSql()})`,
    [],
  );
  const [{ n: bot } = { n: 0 }] = await safe(
    sql`
    select (select count(*) from bot_drafts where status = 'draft')::int
         + (select count(*) from leads l where l.bot_hold is not null and ${notCaredFor('l.id')})::int as n`,
    [],
  ).catch((e) => {
    console.error('Bot count not read:', e.message);
    return [];
  });
  // The Emails tab: businesses that asked on a call to be emailed and have not been emailed yet,
  // replies nobody opened, and bot answers waiting for a person.
  const [{ n: toEmail } = { n: 0 }] = await safe(
    mine
      ? sql`select (select count(*) from lead_tags g join leads l on l.id = g.lead_id where g.tag = 'email-requested'
              and lower(trim(l.owner)) = lower(trim(${mine}))
              and not exists (select 1 from emails e where e.lead_id = g.lead_id and e.status = 'sent'))::int
          + (select count(*) from emails e join leads l on l.id = e.lead_id where e.direction = 'in' and not e.seen
              and lower(trim(l.owner)) = lower(trim(${mine})))::int as n`
      : sql`select (select count(*) from lead_tags g where g.tag = 'email-requested'
          and not exists (select 1 from emails e where e.lead_id = g.lead_id and e.status = 'sent'))::int
        + (select count(*) from emails where direction = 'in' and not seen and lead_id is not null)::int
        + (select count(*) from emails where direction = 'out' and status = 'draft')::int as n`,
    [],
  );
  const call = list.find((s) => s.key === 'call');
  const badge = {
    emails: [toEmail, true],
    calls: [Number(call?.value) || 0],
    messages: [noPhone],
    dnc: [call?.alert ? parseInt(call.alert.text, 10) : 0, true],
    texts: [unread, true],
    bot: [bot, true],
    needs: [counts.needsYou, true],
  };

  // A lead's own page is under Find leads, which a partner does not have: for them it is part of My work.
  const under = placeOf(current);
  const place = level === 'partner' && hiddenSteps(level).includes(under) ? WORK.key : under;
  const tabs = tabsFor(place, level);
  const at = list.findIndex((s) => s.key === place);
  const title =
    at >= 0
      ? list[at].name
      : ({
          [WORK.key]: WORK.name,
          [BOTTLENECK.key]: BOTTLENECK.name,
          [GOALS.key]: GOALS.name,
          [SETTINGS.key]: SETTINGS.name,
          [PROFILE.key]: PROFILE.name,
          [LEADERSHIP.key]: LEADERSHIP.name,
          [HELP.key]: HELP.name,
        }[place] ?? RESULTS.name);
  // The Get Started welcome on a person's first visit (lib/tour.js), and the tour it offers.
  const tour = await tourState(seen);
  // The welcome and tour for the owner, a partner or a salesperson (who sees fewer steps).
  const helpFor = owner ? 'owner' : level === 'partner' ? 'partner' : 'person';
  const closed = (await cookies()).get('side')?.value === 'closed';

  return (
    <>
      {seen?.viewing && (
        <form action={stopViewAction} className="viewing-bar" role="status">
          <span className="viewing-eye" aria-hidden="true" />
          <span>
            <span>
              Viewing as <Who name={name} bold />
            </span>
            <small>Saves go under your name, {seen.admin}</small>
          </span>
          <button className="btn small">Back to admin</button>
        </form>
      )}
      <SideShell startClosed={closed}>
        {/* Below the pipeline the menu is in groups (Thomas, 2026-12-11): Results, Bottleneck, Goals and
            My profile together; Leadership; then Get Started, Settings and Theme together. A row with
            side-join sits close under the row above it, with no line between (app/goals.css). */}
        {/* A partner's jobs in order (Thomas, 2026-12-11), above the pipeline. */}
        {!sales && (
          <div className={`side-rest side-work${place === WORK.key ? ' on' : ''}`}>
            <Link
              prefetch={false}
              href={WORK.href}
              className="side-link"
              title="My work: your jobs in order and what a sale pays you"
              aria-current={place === WORK.key ? 'page' : undefined}
            >
              {place === WORK.key && <Glide name="side-glide" className="side-glide" />}
              <span className="side-dot brief">
                <i />
              </span>
              <span className="side-name">{WORK.name}</span>
            </Link>
          </div>
        )}
        <p className="side-label">Pipeline</p>
        <ol className="side-steps">
          {list.map((s) => (
            <li key={s.key} className={`${s.who}${s.key === place ? ' on' : ''}`}>
              <Link prefetch={false} href={s.href} className="side-link" title={`${s.name}: ${s.line} (${WHO[s.who]})`} aria-current={s.key === place ? 'page' : undefined}>
                {s.key === place && <Glide name="side-glide" className="side-glide" />}
                <span className="side-dot">
                  <i />
                </span>
                {/* The count with its words ("28 to call") under the name; the bare number only in the narrow menu. */}
                <span className="side-name">
                  {s.name}
                  <small>{s.line}</small>
                </span>
                <span className="side-n" aria-hidden="true">
                  {s.value}
                </span>
                {s.alert && <span className="side-alert" title={s.alert.text} />}
              </Link>
              {/* Messages: each stage keeps its own number and opens its own list. Hidden in the narrow menu. */}
              {s.parts && (
                <span className="side-parts">
                  {s.parts.map((p) => (
                    <Link prefetch={false} key={p.key} href={p.href} title={`${p.name}: ${p.line}`} className={stage === p.stage ? 'on' : ''}>
                      <b>{p.value}</b> {p.short}
                    </Link>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className={`side-rest${place === RESULTS.key ? ' on' : ''}`}>
          <Link prefetch={false} href={RESULTS.href} className="side-link" title="Results: the numbers" aria-current={place === RESULTS.key ? 'page' : undefined}>
            {place === RESULTS.key && <Glide name="side-glide" className="side-glide" />}
            <span className="side-dot bars">
              <i />
              <i />
              <i />
            </span>
            <span className="side-name">{RESULTS.name}</span>
          </Link>
        </div>
        {!sales && (
          <div className={`side-rest side-join${place === BOTTLENECK.key ? ' on' : ''}`}>
            <Link
              prefetch={false}
              href={BOTTLENECK.href}
              className="side-link"
              title="Bottleneck: which number is holding the money back"
              aria-current={place === BOTTLENECK.key ? 'page' : undefined}
            >
              {place === BOTTLENECK.key && <Glide name="side-glide" className="side-glide" />}
              <span className="side-dot pinch">
                <i />
              </span>
              <span className="side-name">{BOTTLENECK.name}</span>
            </Link>
          </div>
        )}
        {!sales && (
          <div className={`side-rest side-join${place === GOALS.key ? ' on' : ''}`}>
            <Link
              prefetch={false}
              href={GOALS.href}
              className="side-link"
              title="Goals: the flyer outreach goals and the pace for each week"
              aria-current={place === GOALS.key ? 'page' : undefined}
            >
              {place === GOALS.key && <Glide name="side-glide" className="side-glide" />}
              <span className="side-dot flag">
                <i />
              </span>
              <span className="side-name">{GOALS.name}</span>
            </Link>
          </div>
        )}
        <div className={`side-rest side-join${place === PROFILE.key ? ' on' : ''}`}>
          <Link
            prefetch={false}
            href={PROFILE.href}
            className="side-link"
            title="My profile: my leads, contact and payout method"
            aria-current={place === PROFILE.key ? 'page' : undefined}
          >
            {place === PROFILE.key && <Glide name="side-glide" className="side-glide" />}
            <span className="side-dot person">
              <i />
            </span>
            <span className="side-name">{PROFILE.name}</span>
          </Link>
        </div>
        <div className={`side-rest${place === LEADERSHIP.key ? ' on' : ''}`}>
          <Link
            prefetch={false}
            href={LEADERSHIP.href}
            className="side-link"
            title="Leadership: who leads the team and how to reach them"
            aria-current={place === LEADERSHIP.key ? 'page' : undefined}
          >
            {place === LEADERSHIP.key && <Glide name="side-glide" className="side-glide" />}
            <span className="side-dot star">
              <i />
            </span>
            <span className="side-name">{LEADERSHIP.name}</span>
          </Link>
        </div>
        <div className={`side-rest${place === HELP.key ? ' on' : ''}`}>
          <Link
            prefetch={false}
            href={HELP.href}
            className="side-link side-help"
            title="Get Started: how every part of the app works"
            aria-current={place === HELP.key ? 'page' : undefined}
          >
            {place === HELP.key && <Glide name="side-glide" className="side-glide" />}
            <span className="side-dot help" aria-hidden="true">
              ?
            </span>
            <span className="side-name">{HELP.name}</span>
          </Link>
        </div>
        {owner && (
          <div className={`side-rest side-join${place === SETTINGS.key ? ' on' : ''}`}>
            <Link
              prefetch={false}
              href={SETTINGS.href}
              className="side-link"
              title="Settings: the latest update, switches and setup"
              aria-current={place === SETTINGS.key ? 'page' : undefined}
            >
              {place === SETTINGS.key && <Glide name="side-glide" className="side-glide" />}
              <span className="side-dot gear">
                <i />
              </span>
              <span className="side-name">{SETTINGS.name}</span>
            </Link>
          </div>
        )}
        <ThemeToggle />
        <form action={logout} className="side-me">
          <Link prefetch={false} href="/profile" className="side-name" title="My profile">
            <Who name={name} />
          </Link>
          <button>Sign out</button>
        </form>
      </SideShell>
      <header className="stephead">
        {/* Messages has six tabs for the owner (Training, 2026-12-12): its header is always the wide one, so none is cut off. */}
        <div className={`stephead-in${wide || place === 'inbox' ? ' wide' : ''}`}>
          <b className="stephead-name">
            {at >= 0 && <i>{at + 1}</i>}
            {title}
          </b>
          {/* One tab with the same name as the heading would only repeat it ("Settings / Settings"). */}
          {!(tabs.length === 1 && tabs[0][1] === title) && (
            <div className="tabs">
              {tabs.map(([key, label, href]) => {
                const [count, hot] = badge[key] || [];
                return (
                  <Link prefetch={false} key={key} href={href} className={current === key ? 'on' : ''}>
                    {label}
                    {count ? <span className={`count${hot ? ' hot' : ''}`}>{count}</span> : null}
                    {current === key && <Glide name="tab-ink" className="tab-ink" />}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </header>
      <Tour state={tour} cookieKey={tourKey(seen)} home={tourHome(helpFor)} welcome={welcomeFor(helpFor)} steps={tourFor(helpFor)} />
    </>
  );
}
