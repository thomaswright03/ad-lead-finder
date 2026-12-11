// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (security check round 5 fixes; review round 18 fixes)',
  frontend: [
    'Pause everything now also holds the "it may take an hour or two" email, the agreement copy email and the "Send flyer" button on Orders (it says why). Unpausing lets them go as normal.',
    'A payment page stays open for 30 minutes instead of a day. A customer who comes back later presses Pay again on their pay link and gets a new one.',
    "The Orders sign-in and this status page's sign-in each close for 15 minutes after 20 wrong tries in 15 minutes from anywhere, as well as after 5 from one address. You get one email when that happens.",
    'Review round 18, also on December 11:',
    'Order form: when our database is not answering, the customer now reads "We couldn\'t save your order just now. That is a problem on our side, not yours..." Before, they were told "Too many orders from this connection", which was wrong.',
    'This status page: rows that are checked live and pass (Database, Sign-in, Pause everything) now show the time of that check as their last success. Before they said "Last success: never".',
    'Earlier on December 11: promo box limit, privacy policy and Terms dated December 12, softer home page claims, "website price" wording (PR 130, 132).',
  ],
  all: [
    'Pause everything: a missing setting counts as paused (the schema writes "off" once). lib/flyerDone.js, lib/paid.js and app/orders/actions.js check the switch before each customer email.',
    "Stripe: checkouts expire after 31 minutes (lib/stripe.js CHECKOUT_MINUTES); the return address is always the site's own in production (checkoutOrigin); the amount is whole cents taken from the two-decimal price (lib/site.js cents), tested for every package and promo price.",
    '/api/alerts/flyer answers only a call carrying a one-time token the flyer job wrote into the database (lib/jobToken.js); anything else gets 401.',
    'test/guards.test.mjs walks every page, route and action: each has a check or is on a short public list with its reason.',
    'Content policy: scripts, styles, fonts and requests only from this site; pictures also over https; no eval. Inline scripts are still allowed because the public pages are static (the calling app uses a per-request nonce).',
    'Sign-in tries: lib/loginLimit.js counts per address and per door.',
    'No new cost on the free plans: no extra page renders, one small database write per finished flyer.',
    'Not changed here: backups public with the repository (your choice), separate database logins in Neon, a live press of Pause everything with the result written down.',
    'Review round 18, also on December 11:',
    'app/order/actions.js: a failed read of the hourly order limit has its own words (ORDER_DOWN_WORDS); the limit itself is unchanged.',
    'lib/statusCore.js is the synced copy of shared/statusCore.js (live checks report their last success).',
    'CI runs once per change, on the pull request only.',
    'Earlier on December 11 (PR 129 to 132): order limit fails closed, promo check limit, Permissions-Policy header, sign-in log lines, legal quick wins, lead search moved to ad-lead-search.',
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
