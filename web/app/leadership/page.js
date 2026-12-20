import Link from 'next/link';
import Nav from '@/components/Nav';
import RoleTag from '@/components/RoleTag';
import { requireAuth } from '@/lib/auth';
import { leaderKey, listLeaders } from '@/lib/leaders';
import { sinceWords, SOCIALS, TITLES, withUsFor } from '@/lib/leaderRules';
import { logged } from '@/lib/log';
import { personByName } from '@/lib/people';
import { showPhone } from '@/lib/profileRules';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Leadership' };

// Leadership (Thomas, 2026-12-10): who leads the team and how to reach them, for everyone signed in
// to the app (it is not on the public website). The owner first, then each partner. Each card: photo,
// name and title, what they handle, how long they have been with us, a bio, how to reach them and
// the best times. The owner and partners edit their own card on /leadership/edit.
/** @param {{ searchParams: Promise<Record<string, string | undefined>> }} props */
export default async function Leadership({ searchParams }) {
  const me = await requireAuth();
  const sp = await searchParams;
  const leaders = /** @type {any[]} */ (await listLeaders().catch(logged('leadership: list', [])));
  const mine = me.role === 'owner' ? 'owner' : leaderKey(me);
  const canEdit = !me.viewing && (me.role === 'owner' || (await personByName(me.name))?.access === 'partner');
  const ownerMissing = !leaders.some((l) => l.key === 'owner');
  return (
    <>
      <Nav current="leadership" />
      <main id="main" tabIndex={-1} className="leaders-page">
        <h1>Leadership</h1>
        <p className="muted">The people who lead the team. Reach out with questions about leads, sales, payouts or anything else.</p>
        {sp?.saved && (
          <p className="notice ok" role="status">
            Your leadership profile is saved.
          </p>
        )}
        {ownerMissing && me.role === 'owner' && !me.viewing && (
          <div className="card leader-missing">
            <p>Your card is not on the page yet. Add your photo, bio and how the team can reach you.</p>
            <Link prefetch={false} href="/leadership/edit" className="btn primary">
              Add my leadership profile
            </Link>
          </div>
        )}
        {leaders.length === 0 && !(ownerMissing && me.role === 'owner') && <p className="card muted">No leadership profiles yet.</p>}
        <div className="leaders">
          {leaders.map((l) => (
            <article key={l.key} className="card leader">
              <div className="leader-head">
                <span className="leader-photo">
                  {l.photo_token ? (
                    <img src={`/api/leaders/photo/${l.photo_token}`} alt={`Photo of ${l.name}`} width={96} height={96} />
                  ) : (
                    <span aria-hidden="true">{l.name.charAt(0)}</span>
                  )}
                </span>
                <div>
                  <h2>
                    {l.name} <RoleTag title={l.key === 'owner' ? TITLES.owner : TITLES.partner} />
                  </h2>
                  <p className="leader-handles">{l.handles}</p>
                  <p className="muted small" title={`Since ${sinceWords(l.since)}`}>
                    {withUsFor(l.since)} · since {sinceWords(l.since)}
                  </p>
                </div>
              </div>
              <p className="leader-bio">{l.bio}</p>
              <div className="leader-reach">
                {l.phone && (
                  <>
                    <a className="btn" href={`tel:+1${l.phone}`}>
                      Call {showPhone(l.phone)}
                    </a>
                    <a className="btn" href={`sms:+1${l.phone}`}>
                      Text
                    </a>
                  </>
                )}
                {l.email && (
                  <a className="btn" href={`mailto:${l.email}`}>
                    Email {l.email}
                  </a>
                )}
              </div>
              {SOCIALS.some((s) => l[s.key]) && (
                <div className="leader-social">
                  {SOCIALS.filter((s) => l[s.key]).map((s) => (
                    <a key={s.key} className={`social social-${s.key}`} href={l[s.key]} target="_blank" rel="noopener noreferrer">
                      {s.name}
                    </a>
                  ))}
                </div>
              )}
              {l.best_times && <p className="muted small leader-times">Best times: {l.best_times}</p>}
              {canEdit && l.key === mine && (
                <Link prefetch={false} href="/leadership/edit" className="leader-edit">
                  Edit my card
                </Link>
              )}
            </article>
          ))}
        </div>
      </main>
    </>
  );
}
