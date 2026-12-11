import Nav from '@/components/Nav';
import { salesAway } from '@/lib/access';
import { requireAuth } from '@/lib/auth';
import { OFFER_DRAFT, OPENER, PACKAGES, PER_LEAD, QUALIFIERS } from '@/lib/offerWords';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'What to offer' };

// What to offer past buyers (Thomas, 2026-12-11): the opener, three monthly packages, and for a
// business that says no to all three, Pay only for leads, which they must qualify for. Words only,
// from lib/offerWords.js: no database read.
export default async function OffersPage() {
  const me = await requireAuth();
  await salesAway();
  const first = (me.name || 'me').split(' ')[0];
  return (
    <>
      <Nav current="offers" />
      <main id="main" tabIndex={-1} className="offer-page">
        <h1>What to offer</h1>
        {OFFER_DRAFT && <p className="notice">Draft: the prices here are suggestions, not final yet.</p>}
        <section className="card offer-open">
          <p className="work-eyebrow">Open the call with</p>
          <blockquote>“{OPENER.replace('{me}', first)}”</blockquote>
        </section>
        <h2 className="offer-h">Offer one of these</h2>
        <ol className="offer-packs">
          {PACKAGES.map((p, i) => (
            <li key={p.key} className={`card offer-pack${p.best ? ' best' : ''}`}>
              <span className="work-step">{p.best ? 'Most to offer' : `Package ${i + 1}`}</span>
              <h3>{p.name}</h3>
              <p className="offer-price">
                {p.price} <small>{p.per}</small>
              </p>
              <p className="muted">{p.line}</p>
              <ul className="offer-gets">
                {p.gets.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
              <p className="offer-say">
                <b>Say:</b> “{p.say}”
              </p>
            </li>
          ))}
        </ol>
        <h2 className="offer-h">If they say no to all three</h2>
        <section className="card offer-lead">
          <div className="offer-lead-top">
            <div>
              <span className="work-step">Counter offer · must qualify</span>
              <h3>{PER_LEAD.name}</h3>
              <p className="offer-price">
                {PER_LEAD.price} <small>{PER_LEAD.per}</small>
              </p>
              <p className="muted">{PER_LEAD.line}</p>
              <p className="offer-say">
                <b>Say:</b> “{PER_LEAD.say}”
              </p>
              <p className="small">
                <b>What counts as a lead:</b> {PER_LEAD.lead}
              </p>
              <ul className="offer-gets">
                {PER_LEAD.terms.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
            <div className="offer-quals">
              <p className="work-eyebrow">They qualify only if all of these are true</p>
              <ol>
                {QUALIFIERS.map(([q, why]) => (
                  <li key={q}>
                    <b>{q}</b>
                    <small>{why}</small>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
