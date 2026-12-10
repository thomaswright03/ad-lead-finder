// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 10, 2026 (usage counters)',
  frontend: [
    'Settings has a new Usage section. Claude tokens: how many tokens the setup token used, today, this week, this month or all time, split by what used them (bot replies, making flyers, screenshots, Ask AI...).',
    'Requests to Meta: how many requests the lead finder sent to Facebook in the last 24 hours, and a box for the most it may send in any 24 hours (blank = no limit). The 24 hours roll: old requests stop counting by themselves.',
    'GitHub minutes: minutes used this month, counted per job the way GitHub counts them, with the biggest workflows. The repository is public, so they cost nothing.',
  ],
  all: [
    'Every Claude call (text bot, flyers, flyer checks and photo picking, screenshot reading, Ask AI) now records its tokens; each run saves them at its end (new table claude_usage). The count starts with the first run after this update.',
    'The lead finder counts its page loads and data requests to facebook.com (new table meta_requests), saves them after each search, and stops searching once the last 24 hours reach the maximum set in Settings (bot_settings meta_max_24h). It keeps the leads it already found, and the run summary says it stopped at the limit.',
    'GitHub minutes are read from GitHub with the existing GITHUB_DISPATCH_TOKEN; each finished run is asked once and kept (new table github_run_minutes).',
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
