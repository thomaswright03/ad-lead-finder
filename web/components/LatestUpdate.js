// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'New page in the menu: "Do Not Call". It shows how many leads are checked, how many are on the National Do Not Call Registry, and how many still need a check, with the steps to run one.',
    'Running a check: you choose the list you downloaded from the registry and the page reads it on your computer in a few seconds. The list is not uploaded or stored.',
    'Each lead\u2019s "Call them" step: the Call button and the script are hidden, with the reason, when the number is on the registry or has not been checked in the last 31 days.',
    'Call today: a line at the top says how many leads still need the check.',
    'The menu shows a count next to "Do Not Call" when leads need a check.',
    'Text scripts: where a script said "$14.99" it now says "$14.99 with code FLYER40", because the site shows the full prices and the lower price needs the promo code.',
    'Text scripts 2b and 2c no longer say "one I did for another company". 2b asks "Can I send you an example of the ads I make?" and 2c says "It\u2019s $14.99 with code FLYER40. Here\u2019s an example:" with the site link.',
    'Text script 3 says "Get a better ad" in place of "Get a proven ad".',
    'Sign-in page: after five wrong passwords from the same internet address within 15 minutes, it says "Too many wrong tries" and refuses that address for 15 minutes, even with the right password.',
    'New page "Old records" (linked at the bottom of the Do Not Call page): it shows which records are past the keeping periods in the privacy policy, with a "Delete these" button per line that asks for your PIN.',
  ],
  all: [
    'The permission request text is refused for a number that is on the registry or has not been checked in the last 31 days. The bot does not write one for those numbers either.',
    'Two exceptions: a business that replied YES to the permission request, and a business that texted you first.',
    'The result of each check is kept by phone number, so deleting a lead and importing it again does not lose it.',
    'A number that asked you to stop stays blocked whatever the check says.',
    'Promo code: the text sent after a YES now gives the code FLYER40 and the price with it ($14.99, regular $24.99). The bot quotes prices with the code and names the regular price, and an order taken by text has the code applied.',
    'The dollar amounts the bot may write are now the six full prices and the six prices with the code.',
    'When someone asks the bot whether it is a bot, AI or a real person, it now answers: "I\u2019m an AI assistant that helps Thomas answer texts. Thomas reads these too and can jump in." Before, it said "assistant" without the word AI.',
    'A text that reads like a crisis now gets one fixed text right away: "I\u2019m an automated assistant and can\u2019t help with this, but people can. Call or text 988 any time, or 911 in an emergency." Then it is handed to you and you get an email marked READ NOW. It goes out even when the bot is off or in review mode, at most once a day per number, and never to a number that asked to stop.',
    'On the first of each month you get an email listing what is past its keeping period and the exact steps to delete it. Nothing is deleted by itself.',
    'Keeping periods: orders and uploads 2 years, leads who never bought 1 year after the last contact, texts and permission records 5 years, the do-not-contact list 10 years. Leads marked Do not contact are never in the 1-year group.',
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
