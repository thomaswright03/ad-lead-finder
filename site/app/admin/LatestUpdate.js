// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (screenshot leads no longer get a flyer before they pay)",
  frontend: [],
  all: [
    "Ad screenshots job: it no longer makes a flyer for a screenshot lead. Like every other lead, a flyer is made only after the business pays (owner, Dec 8). This also keeps each run to about a minute.",
    "Earlier today (PR 55): a time limit on flyer making in that job, and a plain sign-in message when the database is down; video ads no longer drop a company (PR 54); only the owner's 12 business types are blocked (PR 53).",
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
