import { redirect } from 'next/navigation';
import LeaderForm from '@/components/LeaderForm';
import Nav from '@/components/Nav';
import { logout } from '@/lib/actions';
import { requireAuth } from '@/lib/auth';
import { leaderKey, leaderOf } from '@/lib/leaders';
import { monthValue } from '@/lib/leaderRules';
import { personByName } from '@/lib/people';
import { showPhone } from '@/lib/profileRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My leadership profile' };

// The owner's or a partner's own Leadership card. A partner who has not filled it in is sent here
// from every page (lib/auth.js, requireAuth) and sees only this form and Sign out until it is saved.
export default async function EditLeader() {
  const me = await requireAuth({ setup: true });
  if (me.viewing) redirect('/leadership');
  const person = me.role === 'owner' ? null : await personByName(me.name);
  if (me.role !== 'owner' && person?.access !== 'partner') redirect('/leadership');
  const had = await leaderOf(leaderKey(me));
  const first = Boolean(person) && !had?.photo_token;
  const leader = {
    name: had?.name || person?.name || me.name,
    handles: had?.handles || '',
    bio: had?.bio || '',
    phone: had ? (had.phone ? showPhone(had.phone) : '') : person?.phone ? showPhone(person.phone) : '',
    email: had ? had.email || '' : person?.email || '',
    best_times: had?.best_times || '',
    linkedin: had?.linkedin || '',
    instagram: had?.instagram || '',
    facebook: had?.facebook || '',
    since: monthValue(had?.since || person?.created_at),
    photo: had?.photo_token ? `/api/leaders/photo/${had.photo_token}` : '',
  };
  const form = <LeaderForm leader={leader} nameLocked={Boolean(person)} first={first} />;
  if (first) {
    return (
      <main id="main" tabIndex={-1} className="leader-setup">
        <form action={logout} className="leader-setup-out">
          <span className="muted">Signed in as {person?.name}</span>
          <button className="btn small">Sign out</button>
        </form>
        <h1>Welcome, Partner</h1>
        <p className="leader-intro">
          You are now a Partner. Before you go on, set up your card for the Leadership page, so everyone on the team knows who you are, what you handle and how to reach you. It
          takes about two minutes.
        </p>
        <section className="card">{form}</section>
      </main>
    );
  }
  return (
    <>
      <Nav current="leadership" />
      <main id="main" tabIndex={-1}>
        <h1>My leadership profile</h1>
        <p className="muted">What everyone signed in to the app sees about you on the Leadership page.</p>
        <section className="card">{form}</section>
      </main>
    </>
  );
}
