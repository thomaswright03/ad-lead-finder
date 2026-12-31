import Link from 'next/link';
import Nav from '@/components/Nav';
import { isOwner, requireAuth } from '@/lib/auth';
import { helpWho } from '@/lib/tour';
import { guideFor, tourHome } from '@/lib/tourWords';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Get Started' };

// Get Started: one entry per feature, in plain words (lib/tourWords.js), only the ones this person
// can use, and the welcome and the tour (Call today, or My work for a partner) to play again (components/Tour.js).
export default async function Page() {
  await requireAuth();
  const who = await helpWho(await isOwner());
  const guide = guideFor(who);
  const home = tourHome(who);
  return (
    <>
      <Nav current="start" />
      <main id="main" tabIndex={-1} className="gs-page">
        <h1>Get Started</h1>
        <p className="muted">What each part of the app is for, and how to use it.</p>

        <section className="card gs-replay" aria-labelledby="gs-replay-title">
          <div>
            <h2 id="gs-replay-title">See it again</h2>
            <p className="muted">
              The tour lights up each part of {home === '/work' ? 'My work' : 'Call today'} with a short tip. Use Next, Back and Skip, or the arrow keys and Esc.
            </p>
          </div>
          <div className="gs-actions">
            <Link prefetch={false} href={`${home}?tour=1`} className="btn primary">
              Take the tour
            </Link>
            <Link prefetch={false} href="/start?welcome=1" className="btn">
              Show the welcome
            </Link>
          </div>
        </section>

        <nav className="gs-toc" aria-label="On this page">
          {guide.map((g) => (
            <div key={g.id}>
              <a href={`#${g.id}`} className="gs-toc-group">
                {g.name}
              </a>
              <ul>
                {g.entries.map((e) => (
                  <li key={e.id}>
                    <a href={`#${e.id}`}>{e.name}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {guide.map((g) => (
          <div key={g.id} id={g.id} className="gs-group">
            <h2 id={`${g.id}-h`}>{g.name}</h2>
            {g.entries.map((e) => (
              <article key={e.id} id={e.id} className="card gs-entry" aria-labelledby={`${e.id}-h`}>
                <h3 id={`${e.id}-h`}>{e.name}</h3>
                <p>
                  <b>What it&apos;s for:</b> {e.what}
                </p>
                <p className="gs-how">
                  <b>How to use it:</b>
                </p>
                <ol>
                  {e.how.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ol>
                {e.tip && (
                  <p className="gs-tipline">
                    <b>Tip:</b> {e.tip}
                  </p>
                )}
              </article>
            ))}
          </div>
        ))}
      </main>
    </>
  );
}
