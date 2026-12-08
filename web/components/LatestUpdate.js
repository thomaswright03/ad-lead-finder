// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 7, 2026',
  frontend: [
    'Each lead\u2019s Texts box: "They said yes, mark OK to text" is now "They said yes: text the permission request". It sends one fixed text asking them to reply YES.',
    'Each lead\u2019s Texts box: a line shows whether permission is on file, asked and waiting, or missing. The text box only appears once they replied YES or texted you first.',
    'Import page: the "said it is OK to text" tick now explains that each lead first gets the reply-YES text.',
    'Bot page: the intro explains the permission step, and this Latest update section is new.',
    'A bot draft can now be a "permission request".',
  ],
  all: [
    'No text leaves the app for a number without a stored written YES, except the one permission request and your own answer to someone who texted first. The request and their YES are kept as proof, even if the lead is deleted.',
    'The bot\u2019s first text is the permission request. After a YES it sends one fixed text with the examples, then works as before. Without a YES it sends no replies and no nudges.',
    'Texts the bot starts go out 8 AM to 8 PM by the lead\u2019s area code (Arizona, Hawaii and Alaska by their own time; every other number only while both coasts are inside those hours).',
    'Order numbers are now long and random, including orders taken by text.',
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
