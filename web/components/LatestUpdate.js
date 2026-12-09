// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (only the owner's 12 business types are blocked)",
  frontend: [],
  all: [
    "Lead finder: only pages whose Facebook category is government, staffing, media, blogs, brands, fashion, clothing, shopping, e-commerce, digital or video creators, public figures or sports are dropped. Every other business type (restaurants, insurance, real estate, churches, apartments...) is now kept; the old \"not a local service\" rule no longer drops anyone (it can be turned back on with filters.require_allowed_category: true).",
    "Earlier today (PR 52): businesses turned down before are checked again on the next run, and the run log names every business dropped for its name or type.",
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
