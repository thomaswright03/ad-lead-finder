// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (legal check quick wins)',
  frontend: [
    'The pay-link text and the pay-link email a caller sends after an order on a call now say "(website price ...)" where they said "(regular ...)". The bot\'s own pay-link text and email say the same.',
    'Old records: the 5-year line is now "Texts, emails and permission records" and also counts and deletes emails older than 5 years.',
    'Nothing else changes on screen in the calling app.',
    "Since the last note here (no double calls), these also went live and are described in their own pull requests: the email bot and the Emails tab, text and email nudges at 23 hours and 3 days, Delivered / Not delivered and Can't text, the status pages, Get Started and the tour, Tempe sales tax, the lead's local time and After hours, the calls and sales graph, what a salesperson can see and do, title badges and Leadership, the lead timeline, and the lead search stopping early.",
  ],
  all: [
    'Legal check of December 10 (32 of 67 met): this round fixes the items that change no behaviour. Report: LEGAL-REPORT-ad-lead-finder-2026-12-10.md in the project files.',
    'The bot is told "Website prices" instead of "Regular prices" (leadfinder/botprompts.py), so it never calls the website price a regular price.',
    'lib/records.js: emails older than 5 years are in the "texts" group, so the privacy policy\'s 5 years for emails has a button behind it.',
    "The Golden set now writes what the bot did with each case (its text, its order without the email address, or why it handed off) in the run log and on the run's summary page.",
    "SECURITY.md has a breach plan: who decides, how to contain it, where the logs are, and Arizona's 45-day notice rule.",
    'Not in this round: backups on the public repository, the picture list, and everything that changes how texting, calling or lead finding works.',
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
