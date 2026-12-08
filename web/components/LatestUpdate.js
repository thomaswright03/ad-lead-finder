// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 7, 2026',
  frontend: [
    'New page in the menu: "Do Not Call". It shows how many leads are checked, how many are on the National Do Not Call Registry, and how many still need a check, with the steps to run one.',
    'Running a check: you choose the list you downloaded from the registry and the page reads it on your computer in a few seconds. The list is not uploaded or stored.',
    'Each lead\u2019s "Call them" step: the Call button and the script are hidden, with the reason, when the number is on the registry or has not been checked in the last 31 days.',
    'Call today: a line at the top says how many leads still need the check.',
    'The menu shows a count next to "Do Not Call" when leads need a check.',
  ],
  all: [
    'The permission request text is refused for a number that is on the registry or has not been checked in the last 31 days. The bot does not write one for those numbers either.',
    'Two exceptions: a business that replied YES to the permission request, and a business that texted you first.',
    'The result of each check is kept by phone number, so deleting a lead and importing it again does not lose it.',
    'A number that asked you to stop stays blocked whatever the check says.',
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
