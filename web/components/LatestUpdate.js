// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 9, 2026 (cheaper Actions use, better lead searches, Spanish texting bot, round 14 and Low fixes)',
  frontend: [
    'Import page: no sideways scroll on phones any more (the hidden file box was wider than the screen).',
    'Results: the funnel follows the leads you contacted in the period through reply, order and paid, so a later step can no longer show more than an earlier one.',
    'Order site: the homepage shows the examples inside the pricing section and the "Before and after" block is gone. The logo and agreement links are full-size tap targets on phones.',
    'Do Not Call page (PR 68): the list you import is stored and checks every new lead until you replace it. The 31-day rule still warns. Re-import your list once.',
    'Texting bot: answers in Spanish when the lead writes Spanish. ALTO, PARAR, BAJA, CANCELAR and similar count as STOP, and the confirmation is in Spanish. The Bot test page shows the same.',
    'Calling app, new look (PR 66): a darker, high-end style with page transitions, loading outlines shaped like each page, and Results laid out as a dashboard. Motion now plays once instead of looping, and the old page fades out before the new one comes in.',
    "Calling app, Theme button (PR 64): Auto, Light or Dark, remembered on this device. The phone's top bar follows the theme.",
    'Calling app, Orders (PR 67): a test order can be deleted from the calling app.',
    'Call today: the pitch script is shown open, not hidden under "More about this lead". After you tap an outcome the page scrolls up to the next lead\'s name and Call button.',
    'Call today: if an outcome tap can\'t be saved (no signal, or a server problem), the card stays and says "Not saved" with a Try again button, instead of a browser error page.',
    'Call today: after "Interested", the bar shows whether the first text really went out, and says so if it failed.',
    'Texts: each text shows Sent, Delivered or Failed from Twilio. The business name is no longer cut to one letter on a phone.',
    'All leads: the search box is full width on phones, with a Clear link and a real label. The table header stays in view while you scroll, empty cells show a dash, and on wide screens the table uses the full width.',
    'Side menu: each count says what it is ("28 to call"). Results has one period control for every number (now including Last 12 months), and the Bot report links back to Results.',
    'The bot page: turning the bot On asks first and says what starts happening.',
    'Phones: old records and payouts tables become labelled blocks, the report list has no gaps, and month links fit on one line.',
    'Buy now: a package is already chosen. If a box is empty, the message appears under the button and the box is focused.',
    "Import uses the same styled file button as the Do Not Call page, with the chosen file's name.",
    'Both apps have a "Skip to content" link for keyboard users. Page titles match their menu names.',
    "Settings: the real settings come first. This Latest Update is at the bottom, with the technical list folded away. The calling app's /admin is centred.",
    "Order site, order form: the form is saved as you type, so a refresh or a closed tab doesn't lose it, and leaving asks first. Pictures are shrunk before sending, and pictures that are too big together get a plain message.",
    'Order form: once a promo code works, the flyer cards show the promo price with the full price struck through. There is no Apply button, because the code is checked as you type. The example flyer says its price and deal are made-up examples.',
    "Order form: a mistyped email gets its own message, and each box's message goes away once you change that box. Boxes stop at their length limit, with a counter under the notes.",
    "Order form: a file that isn't really a picture is refused. The page link must be a Facebook or Instagram page.",
    'Order form: radio buttons are bigger and styled, and footer links are full-size tap targets on phones. Phone numbers are shown one way everywhere: (480) 555-0100.',
    'Pay page: a payment page that didn\'t open shows as an error with the time of the try, and says nothing was charged. Website customers are given our email, not "reply to our text". A paid order can\'t be paid again from its link.',
    'Order site: every page has one main title. Link previews in texts and on Facebook show a picture and a description. Search engines get robots.txt and a sitemap. Printed pages show every section.',
    'Owner pages (Orders and /admin) have an owner header with Orders, Status and Sign out. Mark paid shows its own message if your name is missing, and says what will really happen for this setup.',
    '/admin: network failures are explained in plain words (address not found, no answer, connection failed). Rows only show a last success time when something really succeeded.',
    'Buttons: the red buttons are a deeper red, so the white text is readable (4.5:1 contrast).',
  ],
  all: [
    'Orders job: one order that crashes no longer marks the other paid orders failed; each is tried on its own and counted when it starts.',
    'Low fixes: .coverage is no longer committed, the unused Basic example pictures and five unused exports are gone, README states that CI does not block merges and that the bot runs hourly, and the scorer is type-checked.',
    'Actions minutes: with GitHub Pro (3,000 a month) the ad-screenshot safety-net run is every 3 hours instead of hourly (a texted screenshot still starts a run at once). Checks run once per change, not twice.',
    'Lead searches: new searches for Arizona area codes (480, 602, 623, 520, 928) in several number formats, weak-ad phrases ("text us", "call now"), and Spanish phrases. Searches that found the most leads per run go first, and a search with no ads on two runs is skipped for a week. "Lawn care" and "free estimate" were dropped.',
    'Spanish: the first texts, the pay-link text and the payment-received text are written in Spanish for a Spanish speaker. The bot checks its own Spanish for promises, discounts, delivery times and pressure, like the English ones. A paid flyer from a Spanish order is written in Spanish and its fact check reads Spanish claims.',
    'Payments: the pay link never opens a second checkout for an order that is already paid, or still being paid. A late or stale save can no longer turn a paid order back to unpaid, and paying twice raises an owner alert.',
    '/admin: "Finished flyers emailed" goes Down when email can\'t send, and "Flyers made" goes Down when flyer runs can\'t start. Important rows depend on what they need.',
    'Alerts: when the database is down, a failed job still emails the owner directly. The calling app gives up on a dead database in seconds, not minutes.',
    "Flyer runs: two runs can't build the same paid order (they claim it first). A flyer that keeps timing out stops after 3 tries and asks the owner. A failed start is retried within about 15 to 20 minutes, not the next morning.",
    'Flyer maker: the design skill is read from the newest version each run and the run prints its commit (there is no pin setting). The Golden set runs on every change to the flyer pipeline and includes the fact check.',
    'Fact check: also catches a second wrong area, relative deadlines ("ends tomorrow"), superlatives ("#1", "5-star"), BOGO or half-off offers, and numbers the order never gave.',
    'Animated orders: if the animation fails, the flyer is held and the owner is told, instead of emailing a still as if it were finished.',
    "Lead finder: two pages with the same phone number become one lead. A business that texted first gets a first text that doesn't mention a call.",
    'Texting bot: the order and its draft are saved together. A draft stuck while sending is recovered. A Twilio timeout says the text may have gone out. Discount wording ("you save 40%", "on special") is blocked. "nah" counts as no number on the flyer.',
    'Twilio delivery status is recorded for every text (status callback).',
    "Email: Resend sends carry an idempotency key, so a retry can't send a flyer twice. The orders job logs each customer email.",
    'Maps phone lookup: a timed-out lookup stops its Docker container.',
    "Code quality: strict type checks with a ratchet (no new untyped code), mypy for Python, Prettier format check, more lint rules, complexity ceiling. The texting bot's prompts and queries live in their own files. Contract tests check that Python and JavaScript share the same rules.",
    "Tests: the scraper's coverage went from 20% to 92%. There are new tests for the calling app's routes and the order form's actions. CI shows coverage for Python and both apps, and runs browser tests in Chrome and on an iPhone-sized WebKit.",
    'Removed dead code: Google Sheet output and its packages, the lead-flyer path, the .env reader, the example job, and PROMO_PERCENT in the bot.',
    'Claude use: the yes/no handoff check uses a smaller pinned model (Haiku). Every bot call logs its tokens and cost per feature.',
    'Operations: a rollback procedure in the README, an updated cost section, and a nightly restore check that compares rows. The text bot run starts the flyer run for any paid order still waiting after 15 minutes.',
    'Docs: stale rule text (area codes, README, config example, comments) now matches how the apps really work.',
    'Order numbers no longer skip: saving an order again updates it, and only new orders draw a number.',
    'Order site: Open Graph and X tags with a 1200x630 picture, plus robots.txt and sitemap.xml. Owner pages are kept out of search engines.',
    'Shared code: one GitHub starter and one list of app addresses, copied into both apps by scripts/sync-shared.mjs. A test fails if the copies differ.',
    "Light/dark (PR 64): colours are theme tokens. Browser tests run in Playwright's own image (about 2.5 minutes).",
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
