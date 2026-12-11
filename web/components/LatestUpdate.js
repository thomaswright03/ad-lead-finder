// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (legal check quick wins and review round 17 fixes)',
  frontend: [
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
