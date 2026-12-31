import { listAreas } from '@/lib/areas';
import Link from 'next/link';
import CopyButton from '@/components/CopyButton';
import HowSteps from '@/components/HowSteps';
import AdIdsForm from '@/components/AdIdsForm';
import ImportForm from '@/components/ImportForm';
import Nav from '@/components/Nav';
import RecoverShots from '@/components/RecoverShots';
import ShotPhones from '@/components/ShotPhones';
import { recentShots, shotPhones } from '@/lib/adShots';
import { isOwner, requireAuth } from '@/lib/auth';
import { partnerAway, seenLevel } from '@/lib/access';
import { redirect } from 'next/navigation';
import { fmtTime, safe } from '@/lib/db';
import { logged } from '@/lib/log';
import { telnyxOn } from '@/lib/telnyx';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Import leads' };

const STATUS = { new: 'Reading…', done: 'Added', failed: 'Not added' };

// The app's own number, when TWILIO_FROM is a number (not a Messaging Service id), or Telnyx's.
function appNumber() {
  const m = String((telnyxOn() && process.env.TELNYX_FROM) || process.env.TWILIO_FROM || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? `(${m[1].slice(0, 3)}) ${m[1].slice(3, 6)}-${m[1].slice(6)}` : "the app's texting number";
}

export default async function Import() {
  await requireAuth();
  // Importing is the owner's (Thomas, 2026-12-11 and 12-31): salespeople call and answer Needs you.
  if ((await seenLevel()) === 'sales') redirect('/');
  await partnerAway(); // nor a partner's (Thomas, 2026-12-31)
  const owner = await isOwner();
  const phones = await shotPhones().catch(logged('Import: shotPhones()', []));
  const shots = await safe(recentShots(), []);
  const number = appNumber();
  return (
    <>
      <Nav current="import" />
      <main id="main" tabIndex={-1}>
        <h1>Import leads</h1>

        <section className="card shots">
          <div className="shots-hero">
            <div>
              <p className="goal-kicker">Fastest way in</p>
              <h2>Text a screenshot of a weak ad</h2>
              <HowSteps kind="shot" />
            </div>
            <div className="shots-number">
              <span>Text the picture to</span>
              <b>{number}</b>
              {/^\(/.test(number) && <CopyButton text={number} label="Copy number" />}
            </div>
          </div>
          <details className="shots-rules">
            <summary>How it works, and the rules</summary>
            <p className="muted">
              See a bad Instagram or Facebook ad? Screenshot it and text the picture to <b>{number}</b> from your phone. No grading: the business goes straight to the top of Call
              today. The phone number is read off the ad, or found on Google Maps when the ad has none. Screenshot leads skip the Do Not Call check, since you picked them yourself.
              A number outside our area codes ({listAreas()}) is still called and texted, marked &ldquo;Outside area codes&rdquo;. Up to 4 pictures a text.
            </p>
          </details>
          {owner && <ShotPhones phones={phones} />}
          {owner && <RecoverShots />}
          {shots.length > 0 && (
            <>
              <h3 className="sub">Your latest screenshots</h3>
              <ul className="shotlist">
                {shots.map((s) => (
                  <li key={s.id} className={`shot ${s.status}`}>
                    {(s.pictures || []).length > 0 && (
                      <div className="shotpics">
                        {(s.pictures || []).slice(0, 4).map((m) => (
                          <img key={m} src={`/api/pictures/${m}`} alt="Your screenshot" loading="lazy" />
                        ))}
                      </div>
                    )}
                    <div className="shot-main">
                      <p>
                        <b className={`pill shotstatus ${s.status}`}>{STATUS[s.status] || s.status}</b> <span className="muted">{fmtTime(s.created_at)}</span>
                      </p>
                      {s.result && <p>{s.result}</p>}
                    </div>
                    {(s.lead_refs || []).map((/** @type {string} */ ref) => (
                      <Link prefetch={false} key={ref} className="btn small" href={`/leads/${ref}`}>
                        Open lead
                      </Link>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {owner && (
          <section className="card addlist" id="ads">
            <p className="goal-kicker">More Facebook leads</p>
            <h2>Facebook ads to check</h2>
            <p className="muted">
              Signed in, Facebook&rsquo;s Ad Library shows every ad of a search; the lead search, which is never signed in, sees only the first 30. Paste the Library IDs of ads
              found there. The next lead search opens each one and checks its company with all the usual rules, so only real leads are added, tagged Facebook.
            </p>
            <AdIdsForm />
          </section>
        )}

        <section className="card addlist">
          <p className="goal-kicker">Your own list</p>
          <h2>Add a list</h2>
          <p className="muted">Each line needs a business name and a phone number. A number that is already here is not added twice, and is left exactly as it is.</p>
          <ImportForm />
        </section>
      </main>
    </>
  );
}
