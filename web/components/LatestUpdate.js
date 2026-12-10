// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 10, 2026 (security check, round 3 follow-up)',
  frontend: [
    'Nothing changes on screen. Run logs on GitHub now show phone numbers as 480-408-xxxx, and the Text bot no longer receives a phone number from the apps (it gets a one-time reference).',
  ],
  all: [
    'Security: the public repo\'s run logs no longer print lead phone numbers, and the "text one number" button no longer puts a number in the workflow input (a one-time reference is stored in the database and deleted when the bot picks it up).',
    'Security: separate database logins are now supported. app_web (the two websites) and app_jobs (GitHub jobs) can read and write rows but cannot create or drop tables; app_jobs cannot read sign-in sessions or password hashes; app_backup can only read. A new "Apply database schema" workflow creates tables with an owner login kept in one secret (MIGRATE_DATABASE_URL). Until you create those logins, everything keeps working on the single login as before.',
    'Security: the nightly backup reads with the read-only login when BACKUP_DATABASE_URL is set.',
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
