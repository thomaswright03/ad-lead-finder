// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 9, 2026 (Spanish texting bot, better lead searches, round 14 and 16 fixes)',
  frontend: [
    'Import page: no sideways scroll on phones any more (the hidden file box was wider than the screen).',
    'Results: the funnel follows the leads you contacted in the period through reply, order and paid, so a later step can no longer show more than an earlier one.',
    'Order site: the homepage shows the examples inside the pricing section and the "Before and after" block is gone. The logo and agreement links are full-size tap targets on phones.',
    'Texting bot: answers in Spanish when the lead writes Spanish. ALTO, PARAR, BAJA, CANCELAR and similar count as STOP, and the confirmation is in Spanish. The Bot test page shows the same.',
  ],
  all: [
    'Orders job: one order that crashes no longer marks the other paid orders failed; each is tried on its own and counted when it starts.',
    'Low fixes: .coverage is no longer committed, the unused Basic example pictures and five unused exports are gone, README states that CI does not block merges and that the bot runs hourly, and the scorer is type-checked.',
    'Actions minutes: with GitHub Pro (3,000 a month) the ad-screenshot safety-net run is every 3 hours instead of hourly (a texted screenshot still starts a run at once). Checks run once per change, not twice.',
    'Lead searches: new searches for Arizona area codes (480, 602, 623, 520, 928) in several number formats, weak-ad phrases ("text us", "call now"), and Spanish phrases. Searches that found the most leads per run go first, and a search with no ads on two runs is skipped for a week. "Lawn care" and "free estimate" were dropped.',
    'Spanish: the first texts, the pay-link text and the payment-received text are written in Spanish for a Spanish speaker. The bot checks its own Spanish for promises, discounts, delivery times and pressure, like the English ones. A paid flyer from a Spanish order is written in Spanish and its fact check reads Spanish claims.',
    "Docs: a new Emergency section in the README says how to switch the bot, flyer emails and the lead finder off, and what to do when Claude is down. Tests that run the apps' code now skip with a clear message on a fresh clone until npm ci has run.",
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card latest" id="latest-update">
      <h2>
        Latest update <span className="muted">{LATEST.date}</span>
      </h2>
      <h3>Frontend changes</h3>
      {LATEST.frontend.length ? (
        <ul>
          {LATEST.frontend.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No frontend changes in this round.</p>
      )}
      {/* The full list is long and technical: folded away until asked for. */}
      <details className="latest-all">
        <summary>Everything that changed ({LATEST.all.length} items, more technical)</summary>
        <ul>
          {LATEST.all.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
