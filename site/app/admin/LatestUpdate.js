// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (businesses turned down before are checked again; dropped names are logged)",
  frontend: [],
  all: [
    "Lead finder: every company that was looked at and turned down before (too many ads, a video ad, no phone number) is forgotten once, so the next runs check it again under the looser Dec 8 filters. Companies that are already leads stay marked, so no lead or called business is added twice. Done once through the normal database setup (schema_fixes 'recheck-rejected-2026-12-09').",
    "Lead finder run log: each business dropped for being a person's name, a blocked business type or not a local service is now listed by name with its Facebook categories and Ad Library link (\"drop  NAME [categories]: reason\"), so the owner can check whether the rules drop businesses that need us.",
    "Earlier today (round 7, PR 51): screenshot leads watched on /admin with alerts, the Do Not Call and Import wording fixed, the Pipeline strip shown once, a clearer wrong-password message.",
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
