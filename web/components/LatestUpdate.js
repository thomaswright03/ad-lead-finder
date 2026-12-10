// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 9, 2026 (security check: round 1, fix 2)',
  frontend: [
    'Order site, order form: someone who sends more than 10 orders in an hour from one connection now sees "Too many orders from this connection in the last hour" at the top of the form. Everything they typed stays in the boxes.',
  ],
  all: [
    'Security: the public order form accepts at most 10 orders an hour from one internet address, so a script cannot fill the database with pictures or open thousands of payment pages.',
    'Security: website orders that were never paid are deleted with their pictures after 7 days. Orders made on a call or by text are kept, because their pay link may be used later.',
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
