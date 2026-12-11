// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (security fixes; legal quick wins and review round 17)',
  frontend: [
    'The promo box on the order form stops checking codes after 20 tries in ten minutes from one connection. Nothing else changes on screen.',
    'Privacy policy (/privacy), new date December 12, 2026: now also covers phone numbers and websites from Google Maps and business websites, emails, ad screenshots, photos from a customer\'s website, the people who work with us, the address kept to limit sign-in and order attempts, encrypted backups, who sees what, and how long emails and backups are kept. "We delete it then" now says a person deletes it after a monthly reminder.',
    'Privacy policy and Terms section 8: the texting lines phone carriers expect (numbers and texting permission are not shared for marketing, message frequency varies, reply HELP for help).',
    'Home page wording: "a flyer built to make people stop" (was "people actually stop for"), "a hook made to stop the scroll" (was "they can\'t scroll past"), "Give your next boost a better ad." (was "Your next boost should bring calls."), "A real photo, never AI art" in the Quality list, and a softer answer under "Why only real photos?".',
    'Pay page and order agreement for an order with a promo code: "website price" where they said "regular price".',
    'Terms: new date December 12, 2026; orders save that version.',
    'Since the last note here, 1.8% Tempe sales tax at checkout also went live (its own pull request).',
    'This status page follows the CAO format: product name at the top, a kill switch row, and rows for email, the drip nudges and text delivery; it refreshes with a lighter request (PR 120).',
    'Emails to leads end with a short Unsubscribe footer, and an order can now be taken by email as well as by text (PR 113).',
  ],
  all: [
    'The hourly order limit now refuses the order when the limit itself cannot be read, instead of letting it through.',
    "The promo check is limited to 20 in ten minutes per address, so partners' codes cannot be guessed by trying thousands.",
    "Pause everything: once the switch has been used, only a plain 'off' means running; a damaged value counts as paused.",
    'Every Orders sign-in result (ok, wrong, locked) writes one line to the server log, without the password.',
    'The site sends a Permissions-Policy header (no camera, microphone, location or payment API) and no longer sends X-Powered-By.',
    'Legal check of December 10 (32 of 67 met): this round fixes the items that change no behaviour. No change to ordering, paying or flyer making.',
    'TERMS_VERSION is 2026-12-12 (site/lib/site.js).',
    'Left as it was: "usually in 2 to 15 minutes" (it is also in the bot\'s texts; it needs real order times behind it).',
    "Only partners' promo codes are accepted at checkout, so a salesperson cannot credit a sale by posting a code (PR 126).",
    'The lead search moved to the public repository thomaswright03/ad-lead-search; the status row for the lead run reads the same run records (PR 129).',
    'Order form: the two places that skip a storage error now say why in a comment. Two exports in lib/stripe.js that nothing else used are no longer exported. Saving an uploaded file to disk no longer makes the build warn.',
    'The home page sections fade in as you scroll using CSS only, so they also appear with JavaScript off (checked in this round; no change was needed).',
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
