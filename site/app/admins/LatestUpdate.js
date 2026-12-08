// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 7, 2026',
  frontend: [
    'Thank-you page: no longer shows the buyer\u2019s first name or phone number, and shows the email partly hidden (p\u2022\u2022\u2022@example.com). It now says "by email" only.',
    'Pay page (the link sent by text): the "Emailed to" line shows the email partly hidden.',
    'Admin page: this Latest update section is new.',
  ],
  all: [
    'Order numbers are now long and random, so nobody can open someone else\u2019s thank-you or pay page by guessing. Older short order numbers still open, with the contact details hidden.',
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
