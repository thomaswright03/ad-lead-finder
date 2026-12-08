// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'The button on a lead now reads "They said yes on the call: send the first text". It sends "Hey is this [business] or the owner of [business]?".',
    'When they answer, the examples and the promo code go out by themselves. There is no "Reply YES" step any more.',
    'The import box says "Everyone on this list said yes on a call to being texted". Leads imported without it are never texted until someone marks the yes on the lead.',
  ],
  all: [
    'Only a business marked as having said yes on a call gets a text. Who marked it and when is saved on the lead.',
    'The first text and their answer are stored together. Nothing else goes to the number until they answer.',
    'An answer of "no" or "wrong number" is handed to you and nothing more is sent. STOP still blocks the number.',
    'The first text still needs a Do Not Call check from the last 31 days and only goes out 8 AM to 8 PM.',
    'The test page (botlab) starts with the same first text and waits for your answer.',
    'A business that texted you first, and was never called, is still asked once to reply YES.',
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
