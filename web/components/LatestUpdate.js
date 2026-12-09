// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (companies running video ads now qualify)",
  frontend: [],
  all: [
    "Lead finder: a company that runs video ads is no longer turned down for it; it passes as long as it meets the other rules (owner's decision after the Dec 8 evening test run, where 14 of 40 companies checked were dropped only for a video ad). Setting filters.allow_video: false brings the old rule back.",
    "Earlier today: only the owner's 12 business types are blocked (PR 53); businesses turned down before are checked again and dropped names are logged (PR 52).",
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
