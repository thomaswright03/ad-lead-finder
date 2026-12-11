// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (security fixes; legal quick wins and review round 17)',
  frontend: [
    'My profile: saving your email, phone or how you are paid now asks for your current password. When the email or phone changes, the old email gets a notice and your other browsers are signed out.',
    'PIN boxes now take 4 to 8 digits, so a longer PIN can be set in Vercel (six or more is better). Nothing changes until you set one.',
    'Ask AI says so and does nothing while Pause everything is on.',
    'A salesperson can no longer open the picture or flyer of a lead that belongs to someone else, even with its direct link.',
    'Emails: a reply that cannot be confirmed as really coming from the lead (and does not answer one of our emails) is kept unread with a note on the lead, and the bot does not answer it. A request to stop emails is still honoured.',
    'The pay-link text and the pay-link email a caller sends after an order on a call now say "(website price ...)" where they said "(regular ...)". The bot\'s own pay-link text and email say the same.',
    'Old records: the 5-year line is now "Texts, emails and permission records" and also counts and deletes emails older than 5 years.',
    'Results > Where leads stop: a lead that was never called and is on the Do Not Call list now counts under "Find leads", as the label says (before, it was counted as "Can be called").',
    'Results: the lower tile now says "leads called, all time" (it counts leads with a logged call). The boxes at the top keep "contacted", which means called or texted in the period.',
    'Call card: the hint about the Interested button now says it shows once you tap Answered, and that the first text goes out between 8 AM and 8 PM the lead\'s time (before, it said "right away" even at night).',
    'Results lists on a phone: each row is now tall enough to tap easily. A failed text message no longer ends in two full stops.',
    'Since December 10, in order: Call today keeps your top lead while the page is open and shows "Taken by" (PR 111, 114). Emails show Delivered, Bounced or Spam, and a "Bad email" button sends the lead back to Call today (PR 110, 116). Lead emails come in and the bot answers and takes orders by email (PR 105, 113). Texts show Delivered or Not delivered, and a landline is marked "Can\'t text" (PR 118). Nudges go out after 23 hours and 3 days (PR 119).',
    'Also since December 10: Get Started welcome, guided tour and /start page (PR 121). Each lead shows its local time and an "After hours" mark (PR 123). My profile has a calls and sales graph (PR 124). Title badges by every name and a Leadership page (PR 125). Salespeople see only their own part of the pipeline and can no longer import, edit leads or run the bot (PR 126, 127). Each lead has a timeline, and partners confirm deletes with their own password (PR 128).',
  ],
  all: [
    'Owner sign-in: wrong tries at the app password are now also counted for everyone together (20 in 15 minutes close the owner sign-in for 15 minutes; signed-in browsers keep working). With a new OWNER_NAME setting in Vercel, the app password only works under that one name.',
    'Every sign-in result (ok, wrong, locked) writes one line to the server log, without the password. When a sign-in or the PIN locks, the owner gets one email.',
    'Deny by default: a new proxy (web/proxy.js, list in lib/publicPaths.js) turns away any request without a sign-in cookie unless its address is on a short public list. A test (test/guards.test.mjs) fails when a page, route or action has no sign-in check of its own.',
    "Incoming email: the sender is checked with Resend's SPF, DKIM and DMARC result (lib/emailInbound.js senderProven).",
    "Pause everything: once the switch has been used, only a plain 'off' means running (a damaged value counts as paused), in both apps and the jobs. Ask AI checks the switch in the app and in its GitHub run.",
    "One-time job tokens are stored as a hash (lib/botToken.js), and the daily check's secret is compared in constant time.",
    "The flyer maker's read fence now names every top-level folder of the runner except its own work folder. It is still a block list: running it with no secrets nearby is a separate change that needs a real flyer run to prove.",
    'Claude Code is installed in the GitHub jobs with the secrets taken out of that step.',
    'Order site: the hourly order limit refuses when it cannot be read; the promo box allows 20 checks in ten minutes per address. Both apps send a Permissions-Policy header and no longer send X-Powered-By.',
    "The flyer job no longer prints an order's id in its run log (the id opens that order's pay, thank-you and photo pages). Logs name an order by its customer number (WAS-1001) instead, and an id inside an error message is taken out.",
    'Not changed here (needs you): separate database logins in Neon, branch protection for administrators, and the public backups and lead lists that come from the repository being public.',
    'Legal check of December 10 (32 of 67 met): this round fixes the items that change no behaviour. Report: LEGAL-REPORT-ad-lead-finder-2026-12-10.md in the project files.',
    'The bot is told "Website prices" instead of "Regular prices" (leadfinder/botprompts.py), so it never calls the website price a regular price.',
    'lib/records.js: emails older than 5 years are in the "texts" group, so the privacy policy\'s 5 years for emails has a button behind it.',
    "The Golden set now writes what the bot did with each case (its text, its order without the email address, or why it handed off) in the run log and on the run's summary page.",
    "SECURITY.md has a breach plan: who decides, how to contain it, where the logs are, and Arizona's 45-day notice rule.",
    'Not in this round: backups on the public repository, the picture list, and everything that changes how texting, calling or lead finding works.',
    'lib/results.js: the "furthest step" rule uses the same Do Not Call test as the call queue (listedSql in lib/dnc.js), with a test.',
    'The lead search runs from the public repository thomaswright03/ad-lead-search and stops after 40 searches in a row with nothing new; empty searches are remembered (PR 129). The Daily leads workflow here is the backup.',
    'Checkout adds 1.8% Tempe sales tax as its own line; commission and revenue stay on the pre-tax price (PR 122).',
    'Pages no longer re-read every lead with its flyer photos every 5 seconds, which is what used up the database plan on December 10 (PR 115).',
    'The /admin status page follows the CAO format: product name, kill switch row, email, drip and delivery rows (PR 120).',
    '18 exports nothing else used are no longer exported. README: the install line that failed is fixed, and it no longer says the repository is private or that CI can never block a merge.',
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
