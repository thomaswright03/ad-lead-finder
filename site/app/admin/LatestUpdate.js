// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    "The admin page moved from /admins to /admin (old links still work). It now shows the whole business: orders, flyers made and emailed, the scheduled jobs with their last and next run, the text bot, the calling app, Stripe, email and the database, each as Working, Needs attention, Down or Unknown, grouped by importance.",
    "Settings on the admin page: this Latest update, a switch to hold flyer emails to customers (a finished flyer then waits for you on the orders page), and which settings exist in Vercel.",
    "Order form: every problem is shown at once, next to its own box, and the pictures you chose stay chosen. If the order cannot be saved, it says so in plain words with our email address. If the payment page does not open, it says so plainly instead of showing Stripe’s message.",
    "Order form on a phone: every button and choice is at least 44 pixels tall.",
    "Home page: much lighter (the example pictures are smaller files, and the animated example loads only when you scroll near it).",
    "Home page motion: the top section eases in, sections rise in as you scroll, buttons and price cards lift on hover, and the order total pops when it changes. All of it is off for anyone who asks their device for less motion.",
    "The site has a tab icon, and its own \"page not found\" and \"something went wrong\" pages.",
    "The sign-in page no longer shows setup instructions with technical names.",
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
    "The order site now has automated tests: prices with and without the code, the order form checks, the Stripe signature check, paying once, and emailing a flyer once.",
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
