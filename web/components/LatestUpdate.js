// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'The button on a lead now reads "They said yes on the call: send the first text". It sends "Hey is this [business] or the owner of [business]?".',
    'When they answer, three examples go out by themselves (a Basic picture, a Quality picture and a short Animated video), in a text signed with the first name of whoever sent the first text. There is no "Reply YES" step any more.',
    'Pictures you sent show in the conversation.',
    'You are no longer emailed for every text reply. You get one email when a lead agrees to buy by text (the pay link was sent) and one when they pay.',
    'The Bot page has "Your test numbers" (owner only, with the PIN). A text to your own phone on that list does not wait for 8 AM to 8 PM and needs no Do Not Call check, and clearing its conversation lets the first text go out again.',
    'The import box says "Everyone on this list said yes on a call to being texted". Leads imported without it are never texted until someone marks the yes on the lead.',
  ],
  all: [
    'Only a business marked as having said yes on a call gets a text. Who marked it and when is saved on the lead.',
    'The first text and their answer are stored together. Nothing else goes to the number until they answer.',
    'An answer of "no" or "wrong number" is handed to you and nothing more is sent. STOP still blocks the number.',
    'The first text still needs a Do Not Call check from the last 31 days and only goes out 8 AM to 8 PM.',
    'A bot text that was flagged for you to read no longer sends an email. The lead still shows under "Needs you" with a tag and a note, and it is in the daily report.',
    'Still emailed: a text that reads like a crisis ("READ NOW"), the daily report and the monthly reminder about old records.',
    'Fixed: for numbers outside Arizona, late evening on the west coast (past midnight in the east) wrongly counted as inside 8 AM to 8 PM. First texts and nudges now wait there too.',
    'The text with the examples ends "(if you say STOP we\'ll leave you alone)".',
    'The bot now asks what the flyer should advertise first and brings up our price, the 3-pack and the promo code last.',
    'On a lead that belongs to one of your people, the bot uses that person\'s own promo code in its texts and on the order. Otherwise it uses the usual code.',
    'If the phone company refuses the pictures, the words still go out and a note says so.',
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
