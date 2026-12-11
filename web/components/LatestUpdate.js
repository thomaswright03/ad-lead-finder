// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 ("I know them" button)',
  frontend: [
    'Every lead card with a phone number has an "I know them" button that only the owner sees. It shows the exact text first ("Text <business> this?"), then sends the intro with three Animated example videos. After 8 PM or before 8 AM their time it waits for the bot\'s first run after 8 AM. The card then says the intro went out or is queued.',
    'Settings has a new "Text scripts" box with the intro wording. COMPANY NAME fills itself in (without LLC or Inc.).',
    'The lead\'s history shows "I know them: intro text" with who pressed it.',
  ],
  all: [
    'New lib/knowThem.js (the checks, the send or the queue, the stored wording) and components/KnowThem.js. The server refuses anyone but the owner, and the owner while viewing as someone.',
    'The intro is a first text (deliver() option intro): Pause everything, Do Not Call, stop requests, numbers texts cannot reach and one first text per number all apply. text_consents.intro marks it, so any answer except no or wrong number goes straight to the bot, with no second text.',
    'The bot knows the lead got the intro: no "we spoke on the phone", the three videos all mean Animated, and which one they liked goes in the order notes. Its two nudges for an unanswered intro are new wording.',
    'Fixed: the text bot run passed what it knows about a lead (promo code, trade, ad) to a function that did not accept it, which would have stopped any real reply from being written.',
    'The three videos are web/public/examples/intro-1.mp4 to intro-3.mp4, added by the new flyer looks pull request.',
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
