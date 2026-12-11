// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (security fixes after the round 4 grade)',
  frontend: ['The promo box on the order form stops checking codes after 20 tries in ten minutes from one connection. Nothing else changes on screen.'],
  all: [
    'The hourly order limit now refuses the order when the limit itself cannot be read, instead of letting it through.',
    "The promo check is limited to 20 in ten minutes per address, so partners' codes cannot be guessed by trying thousands.",
    "Pause everything: once the switch has been used, only a plain 'off' means running; a damaged value counts as paused.",
    'Every Orders sign-in result (ok, wrong, locked) writes one line to the server log, without the password.',
    'The site sends a Permissions-Policy header (no camera, microphone, location or payment API) and no longer sends X-Powered-By.',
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
