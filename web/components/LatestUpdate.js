// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 ("I know them" button; security round 5 and review round 18 fixes)',
  frontend: [
    'Results, "Where text conversations stop" (owner and partners), is now one funnel running top to bottom with water flowing down it. Its points are the things the bot asks every business, in order: Is this you?, Examples sent, Their work and promos, Email and flyer details, One flyer or three, then Pay link and Paid. Each stretch is as wide as the leads who got that far, with the newest message sent there, how many answered, how many conversations ended there and how many of those said stop. The bottleneck, red and named at the top, is the step that loses the biggest share of the leads who reach it (13 of 13 at one step beats 15 of 28 at another). The two nudges are listed underneath. The counts are read at most once every five minutes.',
    'Results is now only about texts. The Calling section is gone (the call tiles, call outcomes and calls per day), "Contacted (call or text)" reads "Contacted", and the "Call" step in Where leads stop reads "Ready to text". The page also makes four fewer database reads.',
    "Goals now tracks the real numbers. The weekly targets are leads TEXTED (a lead counts the day its first text goes out). A new line at the top says whether this week is on track or behind and how many to text a day to hit it; each week shows how many were texted and its state; the two big goals show how far along they are. It also warns when the daily limit on first texts (Settings, Text scripts) is too low for a week's target. The counts are read at most once every five minutes.",
    "New Goals page in the side menu (owner and partners): the flyer outreach goals for January 1 (2,000 leads total, 100 new flyer clients), a live countdown, and a chart of the three weeks with each week's leads target. Tap a week to bring it forward. The page reads nothing from the database.",
    'The side menu below the pipeline is now in groups: Results, Bottleneck, Goals and My profile together; Leadership; then Get Started, Settings and Theme together.',
    'Bottleneck has four new buttons, "Use your real numbers": Last day, Last week, Last month, Last year. One tap fills new leads a day, "I know them" texts a day, texts per sale and the average price from what really happened, and a line says what it counted and which boxes it left alone for lack of data. The database is read once per tap, never by itself.',
    'Profiles (the owner\'s My profile) shows how many "I know them" texts were sent: today, the last 7 days, the last 30 days and all time.',
    'New Bottleneck page in the side menu, under Results (owner and partners). Type in new leads a day, "I know them" texts a day, texts per sale, the average price and a monthly goal. A hose beside the numbers carries leads down to dollars and is clamped in red at the number that is holding revenue back, and each number shows what one more of it adds to a month. The numbers are kept in your browser; the page reads nothing from the database.',
    'Before the first text to a number, Twilio checks what kind of line it is (once per number, $0.008). A landline, or a number that does not exist, is not texted: the lead gets the red "Can\'t text" pill and comes back to Call today so you can ask for a cell number. After the check, the call card shows the line type in a small pill (Cell phone, Internet phone, ...).',
    'Every lead card with a phone number has an "I know them" button that only the owner sees. It shows the exact texts first, then sends only the first question ("Is this <business>?"). When they answer (anything but no or wrong number), the intro goes out with three Animated example videos, then the bot takes over. After 8 PM or before 8 AM their time the first text waits for the bot\'s first run after 8 AM.',
    'Settings has a new "Text scripts" box with both wordings, the first question and the intro. COMPANY NAME fills itself in (without LLC or Inc.).',
    'The lead\'s history shows "I know them: intro text" with who pressed it.',
    'The owner now signs in on a page of their own: /owner (there is an "Owner sign-in" link under the form on /login). The app password no longer does anything on /login, which is only for people with their own password.',
    'The first time you sign in as owner on a browser, a six-digit code is emailed to you and you type it in. That browser is then remembered for 90 days. If email is not set up there is no code step, and OWNER_SIGNIN_CODE=off in Vercel turns it off.',
    'An owner sign-in lasts 12 hours, and ends by itself after 2 hours without use. People with their own password keep 30 days. Everyone who was signed in as owner is signed out once when this goes live.',
    "After 20 wrong tries at one person's password in 15 minutes, that person's sign-in closes for 15 minutes, whatever addresses the tries came from. The status page (/admin) sign-in closes the same way.",
    'Pause everything now also holds: the "it may take an hour or two" email to a customer, the agreement copy email, sending a flyer by hand from Orders, and any order the flyer job or text bot had not started when you pressed it. A payment page that was already open closes by itself after 30 minutes.',
    'Review round 18, also on December 11:',
    'Spanish leads: the business name is now followed by the word "Spanish" in a small red pill (Call today, Up next, All leads, the lead page). Before it was a bare asterisk explained only on hover, which a phone never shows.',
    'When the database is not answering: a tapped call outcome is no longer lost. The card says "Not saved. The database is not answering right now..." and keeps the tap with a Try again button. Opening a page then shows the sign-in page with a notice saying why, and that you do not need to sign in again.',
    'Status page (/admin): rows that are checked live and pass (Database, Sign-in, Texting account, Pause everything) now show the time of that check as their last success. Before they said "Last success: never".',
    'Earlier on December 11: My profile asks for your current password before saving contact or payout details; PIN boxes take 4 to 8 digits; Ask AI stops while paused; a salesperson cannot open another person\'s lead picture or flyer; unproven email replies wait for a person; "website price" wording; Results counts and tap sizes (PR 130, 131, 132).',
  ],
  all: [
    'New lib/lineCheck.js: Twilio Lookup v2 Line Type Intelligence, called by deliver() last, after every other check, and only for a number with no texts yet (ours or theirs). The answer is kept in the new line_checks table, so a number is paid for once. Landline and invalid numbers go on text_bad_numbers (codes lookup_landline, lookup_invalid) through textFailed(). A failed check lets the text go. Same Twilio settings as texting, nothing new to set.',
    'New lib/knowThem.js (the checks, the send or the queue, the stored wording) and components/KnowThem.js. The server refuses anyone but the owner, and the owner while viewing as someone.',
    'The intro is a first text (deliver() option intro): Pause everything, Do Not Call, stop requests, numbers texts cannot reach and one first text per number all apply. text_consents.intro marks it, so any answer except no or wrong number goes straight to the bot, with no second text.',
    'The bot knows the lead got the intro: no "we spoke on the phone", the three videos all mean Animated, and which one they liked goes in the order notes. Its two nudges for an unanswered intro are new wording.',
    'Fixed: the text bot run passed what it knows about a lead (promo code, trade, ad) to a function that did not accept it, which would have stopped any real reply from being written.',
    'The three videos are web/public/examples/intro-1.mp4 to intro-3.mp4, added by the new flyer looks pull request.',
    'Separate owner sign-in (lib/auth.js, lib/ownerActions.js, app/owner): its own cookie (crm_owner) and table (owner_sessions). Nothing in the people\'s cookie or sessions table can make anyone the owner; a row there that says "owner" is ignored. Tested in the browser tests.',
    'Emailed code for the owner (owner_codes, owner_devices): six digits, 10 minutes, 5 tries, tied to the browser that asked. With the code step on, the owner-wide password lock is not needed and no longer applies, so nobody can keep the owner out by guessing wrong passwords.',
    'Pause everything: a missing setting now counts as paused in both apps and the jobs (the schema writes "off" once, so a new database starts running). The text bot and flyer job check the switch again before each send and each order.',
    "Stripe checkouts expire after 31 minutes instead of a day. The address Stripe sends a customer back to is always the site's own (never taken from the request) in production.",
    'Prices are turned into whole cents from their two-decimal form (site/lib/site.js cents), with a test over every package and promo price.',
    'Screenshot reader (leadfinder/shots.py) runs behind the same fence as the flyer maker (leadfinder/fence.py) and no longer logs what Claude answered. The fence now also refuses Write and Edit in every folder it refuses Read. It is still a block list, and the flyer maker still uses web tools: true isolation is a redesign, not done here.',
    'Content policy: every page of this app allows scripts only from the app itself with a per-request nonce (proxy.js, lib/csp.js); injected markup cannot run script. The order site allows scripts only from itself (its public pages are static, so no nonce there).',
    'The flyer-finished call to the order site now needs a one-time token the job wrote into the database (site/lib/jobToken.js). The order site has a test that walks every page, route and action for a check (site/test/guards.test.mjs).',
    "Fetching a stranger's web address (a customer's website, an ad's link or picture) now connects to the very address that was checked, so a host that changes its DNS answer is refused (leadfinder/safeurl.py urlopen).",
    'The daily check (/api/watchdog) refuses every GET when CRON_SECRET is not set, previews included.',
    'Logs: the flyer job no longer prints business names; the backup lead run here uses the masked public log and no longer keeps its run log as a download.',
    'CI installs npm packages without running their install scripts; requirements-ai.txt is pinned with hashes.',
    'Database: new tables owner_sessions, owner_devices, owner_codes; owner_sessions.seen_at; a seeded pause_all row. No new cost: one short query per owner page load, one small write at most every five minutes.',
    'Not changed here (needs you or stays by your choice): backups and lead lists public with the repository; separate database logins in Neon; a required review on main; a live press of Pause everything with the result written down (SECURITY.md has the steps).',
    'Review round 18, also on December 11:',
    'New lib/outage.js (dbAnswers, the words shown) and signedOutByOutage in lib/auth.js; it is asked only after a sign-in could not be read, so a normal page makes no extra database read. tryOutcome in lib/actions.js returns a retry answer.',
    'shared/statusCore.js: a check can mark itself live; row() then reports now as last_success when it passes. Two new tests.',
    'CI runs once per change (on the pull request) and no longer again on the push to main, because the branch rule on main already requires the four checks. About half the CI minutes.',
    'README: RESEND_API_KEY, EMAIL_FROM and BOT_ALERT_TO are listed as GitHub secrets, here and in ad-lead-search, so a job that cannot reach the database can still email the owner.',
    'Not in this round: unit tests for the whole of lib/actions.js, and typing the 1,104 untyped parameters.',
    'Earlier on December 11 (PR 129 to 132): owner-wide sign-in lock, sign-in log lines and lock emails, deny-by-default proxy, sender check on incoming email, hashed job tokens, wider flyer fence, order ids out of logs, legal quick wins, review round 17 fixes, lead search moved to ad-lead-search.',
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
