// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (legal check quick wins)',
  frontend: [
    'Privacy policy (/privacy), new date December 12, 2026: now also covers phone numbers and websites from Google Maps and business websites, emails, ad screenshots, photos from a customer\'s website, the people who work with us, the address kept to limit sign-in and order attempts, encrypted backups, who sees what, and how long emails and backups are kept. "We delete it then" now says a person deletes it after a monthly reminder.',
    'Privacy policy and Terms section 8: the texting lines phone carriers expect (numbers and texting permission are not shared for marketing, message frequency varies, reply HELP for help).',
    'Home page wording: "a flyer built to make people stop" (was "people actually stop for"), "a hook made to stop the scroll" (was "they can\'t scroll past"), "Give your next boost a better ad." (was "Your next boost should bring calls."), "A real photo, never AI art" in the Quality list, and a softer answer under "Why only real photos?".',
    'Pay page and order agreement for an order with a promo code: "website price" where they said "regular price".',
    'Terms: new date December 12, 2026; orders save that version.',
    'Since the last note here, 1.8% Tempe sales tax at checkout also went live (its own pull request).',
  ],
  all: [
    'Legal check of December 10 (32 of 67 met): this round fixes the items that change no behaviour. No change to ordering, paying or flyer making.',
    'TERMS_VERSION is 2026-12-12 (site/lib/site.js).',
    'Left as it was: "usually in 2 to 15 minutes" (it is also in the bot\'s texts; it needs real order times behind it).',
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card latest">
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
