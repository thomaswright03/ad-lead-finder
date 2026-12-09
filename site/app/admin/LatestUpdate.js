// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (screenshot runs can't run for most of an hour; a clear sign-in message when the database is down)",
  frontend: [
    "Sign-in page: when the app can't reach its database, signing in now says so in plain words (\"Signing in isn't working because the app can't reach its database right now...\") instead of the general \"This page didn't load\" page.",
  ],
  all: [
    "Ad screenshots job: making flyers for new screenshot leads now stops starting new flyers after 8 minutes, and names the leads left without one in the log (they get one with \"Make the flyer again\" on their card). On Dec 8 one run spent 48 minutes making flyers for a batch of screenshots and held up every newer screenshot until it was cancelled.",
    "Earlier today: video ads no longer drop a company (PR 54); only the owner's 12 business types are blocked (PR 53); businesses turned down before are checked again (PR 52).",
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
