// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (lead search moved, shorter runs)',
  frontend: [],
  all: [
    "The twice-a-day lead search now runs from its own public repository (thomaswright03/ad-lead-search), which checks out this code and saves leads to the same database, so it uses none of this repository's GitHub minutes. The Daily leads workflow here stays as the backup: its scheduled runs only make flyers for paid orders still waiting, and Run workflow by hand still does a full search.",
    'A lead run now also stops after 40 searches in a row that bring no new company to look up (scrape.stop_after_empty_searches), instead of always using its 70 minutes.',
    "Searches that show no ads are now remembered (before, they were tried first again on every run: 148 of the 195 searches on the afternoon of December 10 showed no ads). A search made in the last 20 hours goes to the back of the line, so the afternoon run does not repeat the morning's.",
    "With PUBLIC_LOG=1 the run log shows no business name, link or full phone number (leadfinder/publiclog.py), because the other repository's logs are public. No run-log file is kept there.",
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
