// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 10, 2026 (no double calls)',
  frontend: [
    'Call today: the lead at the top of your Call today stays yours while the page is open (before, the hold ran out after 15 minutes and the next caller got the same business). Leads someone else has open now stay in their place in Up next, marked "Taken by" with no Call button, instead of being pushed to the bottom. While you View as someone, Call today shows what they would get.',
    'A lead belongs to the first person who calls, texts or imports it: its callbacks and follow-ups come up only in their Call today, and other people see "Sam\'s lead" with no Call button.',
    'Call today warns you about call-back leads that go back to the shared pool tomorrow: a call-back lead goes back by itself 3 days after its follow-up day if its owner has not acted.',
    'Payouts > Sign-in, share and access: "Move all of Sam\'s open leads to" another person or the shared pool (needs your PIN). On a lead page, "Give this lead to someone" can now also send it to the shared pool.',
  ],
  all: [
    'New lib/ownership.js: releaseStale (run when Call today opens), goingBackSoon, moveAll and release. Each release or move writes a lead_touches row (kind released or given) and a note on the lead.',
    'Commission goes to whoever owns the lead at the moment of sale: a lead that went back to the pool ends the earlier claim, so one sale is never paid twice (lib/payoutRules.js creditFor, with a test).',
    'An imported lead that sits 3 days past its follow-up day also goes back to the pool (before, importing made it yours for good). Sold and closed leads never move by themselves.',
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
