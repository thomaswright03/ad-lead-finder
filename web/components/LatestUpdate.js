// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (review round 18 fixes)',
  frontend: [
    'Spanish leads: the business name is now followed by the word "Spanish" in a small red pill (Call today, Up next, All leads, the lead page). Before it was a bare asterisk explained only on hover, which a phone never shows.',
    'When the database is not answering: a tapped call outcome is no longer lost. The card says "Not saved. The database is not answering right now..." and keeps the tap with a Try again button. Opening a page then shows the sign-in page with a notice saying why, and that you do not need to sign in again.',
    'Status page (/admin): rows that are checked live and pass (Database, Sign-in, Texting account, Pause everything) now show the time of that check as their last success. Before they said "Last success: never".',
    'Nothing else changes on screen. The earlier note (legal quick wins and review round 17) is in pull requests 130 and 131.',
  ],
  all: [
    'New lib/outage.js (dbAnswers, the words shown) and signedOutByOutage in lib/auth.js; it is asked only after a sign-in could not be read, so a normal page makes no extra database read. tryOutcome in lib/actions.js returns a retry answer.',
    'shared/statusCore.js: a check can mark itself live; row() then reports now as last_success when it passes. Two new tests.',
    'CI runs once per change (on the pull request) and no longer again on the push to main, because the branch rule on main already requires the four checks. About half the CI minutes.',
    'README: RESEND_API_KEY, EMAIL_FROM and BOT_ALERT_TO are listed as GitHub secrets, here and in ad-lead-search, so a job that cannot reach the database can still email the owner.',
    'Not in this round: unit tests for the whole of lib/actions.js, and typing the 1,104 untyped parameters.',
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
