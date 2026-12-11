// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (review round 18 fixes)',
  frontend: [
    'Order form: when our database is not answering, the customer now reads "We couldn\'t save your order just now. That is a problem on our side, not yours..." Before, they were told "Too many orders from this connection", which was wrong.',
    'This status page: rows that are checked live and pass (Database, Sign-in, Pause everything) now show the time of that check as their last success. Before they said "Last success: never".',
    'Nothing else changes on screen. The earlier note (legal quick wins and review round 17) is in pull requests 130 and 131.',
  ],
  all: [
    'app/order/actions.js: a failed read of the hourly order limit has its own words (ORDER_DOWN_WORDS); the limit itself is unchanged.',
    'lib/statusCore.js is the synced copy of shared/statusCore.js (live checks report their last success).',
    'CI runs once per change, on the pull request only.',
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
