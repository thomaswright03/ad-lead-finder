// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'Privacy policy and Terms of service: the sentence about marketing texts no longer says permission is always "in writing". It now says texts go only to a number whose owner agreed to them, on a call with us or in writing.',
  ],
  all: [
    'This matches how texting works since the first text was changed to "Hey is this [business]?": the yes on the call is the permission, and there is no "Reply YES" step for businesses you called.',
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card">
      <h2>Latest update <span className="muted">{LATEST.date}</span></h2>
      <h3>What you will notice</h3>
      {LATEST.frontend.length ? <ul>{LATEST.frontend.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">No frontend changes in this round.</p>}
      <h3>Everything that changed</h3>
      <ul>{LATEST.all.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}
