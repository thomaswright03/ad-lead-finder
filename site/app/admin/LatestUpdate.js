// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (review round 17 fixes, and everything since December 10)',
  frontend: [
    'Checkout: the Stripe payment page now adds 1.8% Tempe sales tax as its own line; the flyer prices on the site are unchanged (PR 122).',
    'This status page follows the CAO format: product name at the top, a kill switch row, and rows for email, the drip nudges and text delivery; it refreshes with a lighter request (PR 120).',
    'Emails to leads end with a short Unsubscribe footer, and an order can now be taken by email as well as by text (PR 113).',
  ],
  all: [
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
