import Link from 'next/link';
import CallGoal from '@/components/CallGoal';
import CountUp from '@/components/CountUp';
import MyLeads from '@/components/MyLeads';
import Nav from '@/components/Nav';
import RoleTag from '@/components/RoleTag';
import ProfileGraph from '@/components/ProfileGraph';
import { ChangePassword, ProfileForm } from '@/components/ProfileForms';
import { requireAuth } from '@/lib/auth';
import { callsToday, goalOf } from '@/lib/goal';
import { graphDays } from '@/lib/graph';
import { leadsOf, listPeople, MIN_PASSWORD, personByName } from '@/lib/people';
import { STAGES } from '@/lib/myLeads';
import { payWords, showPhone } from '@/lib/profileRules';
import { startViewAction } from '@/lib/viewActions';
import { TITLES } from '@/lib/leaderRules';

import { knowThemCounts } from '@/lib/knowThemStats';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'My profile' };

// "I know them" texts sent (Thomas, 2026-12-11): just how many went out.
/** @param {{ today: number, week: number, month: number, all: number }} props */
function KnowThemStats({ today, week, month, all }) {
  const tiles = [
    ['Today', today],
    ['Last 7 days', week],
    ['Last 30 days', month],
    ['All time', all],
  ];
  return (
    <section className="card kt-stats" aria-label="Auto Send texts sent">
      <h2>Auto Send texts sent</h2>
      <dl>
        {tiles.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <CountUp value={Number(n)} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// A person's own page: where their leads are in the pipeline (each opens read-only, with its
// conversation), how to reach them (for a forgotten password), how they want their share paid, and
// their password. The owner picks a person to see their leads; the owner's own sign-in has no profile.
/** @param {{ searchParams: Promise<Record<string, string | undefined>> }} props */
export default async function Profile({ searchParams }) {
  const me = await requireAuth();
  const sp = await searchParams;
  const stage = STAGES.some((s) => s.key === sp?.s) ? String(sp.s) : '';
  if (me.role === 'owner') {
    const people = await listPeople();
    const pick = people.find((/** @type {any} */ p) => p.key === sp?.p);
    return (
      <>
        <Nav current="profile" />
        <main id="main" tabIndex={-1}>
          <h1>Profiles</h1>
          <CallGoal made={await callsToday(me.name)} goal={await goalOf(me.name)} />
          {!pick && <KnowThemStats {...await knowThemCounts()} />}
          {!pick && <ProfileGraph {...await graphDays(null)} who="everyone" />}
          <div className="card">
            <p className="muted">
              You sign in as the owner with the app&apos;s password (APP_PASSWORD in Vercel), so you have no profile of your own. Your photo, bio and contact for the team are on{' '}
              <Link prefetch={false} href="/leadership">
                Leadership
              </Link>
              . Each person you add on{' '}
              <Link prefetch={false} href="/payouts">
                Payouts
              </Link>{' '}
              has a profile: pick a person to see their leads as they see them.
            </p>
            <div className="row people-pick">
              {people.length === 0 && <span className="muted">Nobody added yet.</span>}
              {people.map((/** @type {any} */ p) => (
                <Link prefetch={false} key={p.key} href={`/profile?p=${encodeURIComponent(p.key)}`} className={`btn${pick?.key === p.key ? ' primary' : ''}`}>
                  {p.name} <RoleTag title={p.access === 'partner' ? TITLES.partner : TITLES.sales} />
                </Link>
              ))}
            </div>
          </div>
          {pick && (
            <form action={startViewAction} className="card view-as">
              <input type="hidden" name="person" value={pick.key} />
              <div>
                <h2>See the app as {pick.name}</h2>
                <p className="muted">
                  Their menu, their leads, their profile and their goal, exactly as they see them. Anything you save while viewing is recorded under your own name, so no call or
                  sale is credited to them.
                </p>
              </div>
              <button className="btn primary">View as {pick.name}</button>
            </form>
          )}
          {pick && <CallGoal key={pick.key} made={await callsToday(pick.name)} goal={await goalOf(pick.name)} who={pick.name} />}
          {pick && <ProfileGraph key={`g${pick.key}`} {...await graphDays(pick.name)} who={pick.name} />}
          {pick && <MyLeads leads={await leadsOf(pick.name)} stage={stage} base={`/profile?p=${encodeURIComponent(pick.key)}`} who={pick.name} />}
        </main>
      </>
    );
  }
  const p = await personByName(me.name);
  if (!p) return null;
  return (
    <>
      <Nav current="profile" />
      <main id="main" tabIndex={-1}>
        <h1>My profile</h1>
        <section className="card profile-card">
          <div className="profile-head">
            <span className="profile-avatar" aria-hidden="true">
              {p.name.charAt(0).toUpperCase()}
            </span>
            <div>
              <h2>
                {p.name} <RoleTag title={p.access === 'partner' ? TITLES.partner : TITLES.sales} />
              </h2>
              <p className="muted">
                {p.rate}% of each sale{p.code && p.access === 'partner' ? ` · your promo code ${p.code}` : ''}
              </p>
            </div>
          </div>
          <dl className="profile-facts">
            <dt>Email</dt>
            <dd>{p.email || <span className="muted">not added</span>}</dd>
            <dt>Phone</dt>
            <dd>{p.phone ? showPhone(p.phone) : <span className="muted">not added</span>}</dd>
            <dt>Paid by</dt>
            <dd>{payWords(p.pay_method, p.pay_handle) || <span className="muted">not chosen yet</span>}</dd>
          </dl>
          {!p.email && !p.phone && <p className="notice">Add an email or phone below, so you can reset your password if you forget it.</p>}
        </section>
        <CallGoal made={await callsToday(p.name)} goal={await goalOf(p.name)} />
        <ProfileGraph {...await graphDays(p.name)} />
        <MyLeads leads={await leadsOf(p.name)} stage={stage} base="/profile" who="you" />
        <section className="card">
          <h2>Contact and payout</h2>
          <p className="muted">Your share is sent by the method you pick. Check the handle: money sent to a wrong one is hard to get back.</p>
          <ProfileForm profile={{ email: p.email || '', phone: p.phone ? showPhone(p.phone) : '', method: p.pay_method || '', handle: p.pay_handle || '' }} />
        </section>
        <section className="card">
          <h2>Password</h2>
          <ChangePassword min={MIN_PASSWORD} />
        </section>
      </main>
    </>
  );
}
