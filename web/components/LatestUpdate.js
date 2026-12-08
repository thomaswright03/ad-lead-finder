// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'Deleting a lead: the text under "Delete this lead" now says a Do not contact number stays on your no-call list.',
    'A lead you import or the lead finder adds with a number on your no-call list shows up already marked Do not contact, with no Call button and no texts.',
  ],
  all: [
    'Your own no-call list is now kept by phone number, apart from the leads. A number goes on it the moment its lead is marked Do not contact, by a call outcome or a stop request, and stays when the lead is deleted.',
    'Numbers already marked Do not contact were copied onto the list.',
    'Taking Do not contact off a lead on purpose takes its number off the list.',
    'The list is kept 10 years and shows on the Old records page with the rest of the do-not-contact records.',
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
