import { listAreas } from '@/lib/areas';
import Link from 'next/link';
import ImportForm from '@/components/ImportForm';
import Nav from '@/components/Nav';
import ShotPhones from '@/components/ShotPhones';
import { recentShots, shotPhones } from '@/lib/adShots';
import { isOwner, requireAuth } from '@/lib/auth';
import { fmtTime, safe } from '@/lib/db';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Import leads' };

const STATUS = { new: 'Reading…', done: 'Added', failed: 'Not added' };

// The app's own number, when TWILIO_FROM is a number (not a Messaging Service id).
function appNumber() {
  const m = String(process.env.TWILIO_FROM || '')
    .replace(/\D/g, '')
    .match(/^1?(\d{10})$/);
  return m ? `(${m[1].slice(0, 3)}) ${m[1].slice(3, 6)}-${m[1].slice(6)}` : "the app's texting number";
}

export default async function Import() {
  await requireAuth();
  const owner = await isOwner();
  const phones = await shotPhones().catch(logged('Import: shotPhones()', []));
  const shots = await safe(recentShots(), []);
  return (
    <>
      <Nav current="import" />
      <main id="main" tabIndex={-1}>
        <h1>Import leads</h1>

        <section className="card shots">
          <h2>Text a screenshot of a weak ad</h2>
          <p className="muted">
            See a bad Instagram or Facebook ad? Screenshot it and text the picture to <b>{appNumber()}</b> from your phone. No grading: the business goes straight to the top of
            Call today. The phone number is read off the ad, or found on Google Maps when the ad has none. Screenshot leads skip the Do Not Call check, since you picked them
            yourself. A number outside our area codes ({listAreas()}) is still called and texted, marked &ldquo;Outside area codes&rdquo;. Up to 4 pictures a text.
          </p>
          {owner && <ShotPhones phones={phones} />}
          {shots.length > 0 && (
            <ul className="shotlist">
              {shots.map((s) => (
                <li key={s.id}>
                  <div className="shotpics">
                    {(s.media_ids || []).slice(0, 4).map((m) => (
                      <img key={m} src={`/api/texts/media/${m}`} alt="Your screenshot" loading="lazy" />
                    ))}
                  </div>
                  <div>
                    <p>
                      <b className={`shotstatus ${s.status}`}>{STATUS[s.status] || s.status}</b> <span className="muted">{fmtTime(s.created_at)}</span>
                    </p>
                    {s.result && <p>{s.result}</p>}
                    {(s.lead_ids || []).map((id) => (
                      <Link key={id} className="btn" href={`/leads/${id}`}>
                        Open lead
                      </Link>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <h2>Add a list</h2>
        <p className="muted">Add your own list. Each line needs a business name and a phone number. A number that is already here is not added twice.</p>
        <ImportForm />
      </main>
    </>
  );
}
