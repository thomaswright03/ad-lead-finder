// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    "Settings (side menu, owner only) is new. It holds this Latest update, the switch to hold flyer emails to customers, the database restore-test record, and what is still not set up, in plain words. This section moved here from the Bot page.",
    "Status page at /admin, with its own admin sign-in. It shows whether everything is working: leads, the text bot, flyers, each scheduled job with its last and next run, the database, texting, and the order site. \"As JSON\" gives the same for a monitor.",
    "Results now shows sales, not only activity: for today, 7 days and 30 days, how many leads were called, said yes, were texted, answered, ordered and paid, with the rate at each step. Each number opens the list behind it.",
    "Tags read in plain words everywhere (\"OK to text\" instead of ai-outreach-eligible), and setup messages with technical names are gone from the Bot pages. They are on Settings, for you only.",
    "Sign in: the boxes have labels, and your name stays filled in after a wrong password.",
    "Dates read the same everywhere, like \"Tue, Dec 8\".",
    "Every page has its own browser-tab title, and the app has a tab icon.",
    "The Import page and the tab strip fit a phone screen without scrolling sideways.",
    "A page that fails, or an address that does not exist, now shows a plain page with a way back instead of a blank or technical error.",
    "Small, quick motion: pages and cards ease in, and buttons respond to a press. It is turned off for anyone who asks their device for less motion.",
  ],
  all: [
    "Daily lead finder: it now runs many more searches (34 kinds of business across 25 Arizona cities, up to 45 minutes), starts each day with the searches that have gone longest without a run, and looks again at pages checked more than 30 days ago. It aims for 20 new leads a day and says in its log, step by step, where the rest were dropped.",
    "Every scheduled job (daily leads, flyer orders, text bot, bot daily report) now records each run. If a run fails, finds fewer leads than the target, or does not run at all, you get one email about it, and the status page shows it.",
    "One price list (prices.json) is now read by the website, the calling app and the text bot, so they cannot drift apart. The prices and the promo code are unchanged.",
    "One database layout file (db/schema.sql) now sets up every table, once per version and under a lock, instead of 13 places creating tables while pages load (which had clashed in production).",
    "Marking an order paid and emailing a finished flyer can no longer happen twice when two signals arrive at once.",
    "The AI model and the Claude Code version are pinned (claude.json), and a fixed set of sample replies and flyers (the \"golden set\") can be run to check quality before changing them.",
    "Automatic checks (tests, lint and a full build of both apps) now run on every pull request.",
    "Errors that used to be ignored quietly are now written to the logs with what was being done.",
    "The first text shortens a long business name at a whole word and drops endings like \"LLC\".",
    "The README now matches how things really work, lists every setting, and explains backups and how to test a restore.",
    "From the two rounds before this one, now listed here: the calling app was rebuilt as seven pipeline steps plus Results in a side menu (#38); the orders page got photo upload and \"Make the flyer again\", delivery is described as \"usually 2 to 15 minutes\", and owner emails are sent only for orders (#37).",
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card latest">
      <h2>Latest update <span className="muted">{LATEST.date}</span></h2>
      <h3>Frontend changes</h3>
      {LATEST.frontend.length ? <ul>{LATEST.frontend.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">No frontend changes in this round.</p>}
      <h3>Everything that changed</h3>
      <ul>{LATEST.all.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}
