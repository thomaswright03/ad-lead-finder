// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 8, 2026 (third round)",
  frontend: [
    "Numbers outside our area codes (480, 520, 602, 623, 928): these leads are kept but can't be called or texted. The lead card shows \"Outside our area codes — saved for later\" with \"Do not call or text\", no Call button, and only the \"end\" outcomes. They are left out of Call today, Up next and every \"to call\" count. A line under the progress box says how many were left out.",
    "Do Not Call page (/dnc): a new \"Saved for later: numbers outside our area codes\" section shows how many leads are saved for each area code (all, still open, newest), with a link to the list. These area codes are not in the \"area codes that need a list\" to-do.",
    "All leads on a phone: each lead is a card showing the business, the trade and city, the status, the next follow-up and the phone number on one line (tap to call when the lead may be called). Wider screens keep the table, and phone numbers there no longer wrap. A new status filter, \"Outside our area codes\", lists the saved leads.",
    "Results on a phone: the step names stay fixed on the left while the numbers scroll, and the cells are tighter.",
    "A lead whose flyer could not be made now says so in plain words and has a \"Make the flyer again\" button. The button starts the flyer run and does not show a command line.",
    "After 5 tries with no answer or voicemail and no other contact, a lead leaves Call today as \"Stopped after 5 tries\". The card says why.",
    "Bot page: drafts waiting for you have plain labels (\"Answer to their text\", \"First text\", \"First nudge\", \"Payment received\"…) instead of code names.",
    "Status page (/admin): a new Important row, \"Texts to leads go out\", is Down when Twilio isn't set up, refuses the account or is inactive, or when the last text failed and none has gone out since. The top line goes Down with it. The check never sends a text.",
    "Motion: the next lead grows out of its Up next row instead of sliding in. In Texts, a conversation's picture moves from the list to the top of the conversation. The \"left today\" number and the Results numbers count to their new value, and the Results bars fill from the left. All of it is off for anyone who asks their device for less motion.",
    "Phone side menu: Escape closes it and puts focus back on the menu button.",
    "Each lead page's browser tab shows the business name (for example \"Desert Sun Pools · Lead calls\").",
    "Spacing: every padding, margin and gap now comes from one spacing scale (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80px), so a few gaps moved by a pixel or two.",
  ],
  all: [
    "Area codes: the five area codes we call live in one file, area-codes.json, which is copied into the calling app and read by the lead finder. The CALL_AREA_CODES setting (for example \"480,520,602,623,928,505\") overrides the list without a code change. The rule is enforced on the server. Logging a call outcome, marking a lead OK to text, tagging it for the AI bot and every text the app or the bot sends all refuse a number outside the list (a STOP confirmation still goes out). A text the bot queued for such a number is not sent, and the bot stops choosing that lead (its ai-outreach-eligible tag is removed, with a note).",
    "Lead finder: \"Saved N leads to call\" counts only leads we can call. Out-of-area leads are counted separately (\"plus M outside our area codes, saved for later\"), they don't count toward the daily target and they don't get a flyer made. When a run falls short of its target, the log and the run summary name the filter that removed the most candidates and the config setting to widen.",
    "Order site: a paid Quality or Animated order whose flyer needs a photo now emails the customer straight away. The email says the order is safe, nothing more is charged, and gives a link to a new page where they send the photo, which restarts the flyer. The thank-you and pay pages no longer promise 2 to 15 minutes when the photo is missing.",
    "Timeouts: Stripe (10 s), Twilio (10 s), Resend (15 to 20 s) and GitHub (10 s) calls now give up instead of hanging. The customer or caller sees the existing plain-language error, and the order stays saved and unpaid. A test points Stripe at a server that never answers.",
    "Type checking now covers app/ and components/ as well as lib/ in both apps, with strict null checks, and CI runs it.",
    "Python formatting: the code was formatted once with ruff, and CI checks it (ruff format --check).",
    "The AI-judging path (an Anthropic API key) is no longer installed on the daily run. It moved to requirements-ai.txt and is labelled as not used in production.",
    "web/.env.example was removed. The README explains how to try the calling app on your own computer with exported variables.",
    "Daily leads workflow: a new \"remake\" input makes up to 3 failed flyers again. The calling app's button starts it.",
    "Tests: new tests for the area-code rule (queue, counts, /dnc summary, every kind of text refused), the texting status row, the 5-tries rule, the photo request email, the no-photo wait text, remaking with a photo and the Stripe timeout.",
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card latest">
      <h2>Latest update <span className="muted">{LATEST.date}</span></h2>
      <h3>Frontend changes</h3>
      {LATEST.frontend.length ? <ul>{LATEST.frontend.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">No frontend changes in this round.</p>}
      <h3>Everything that changed</h3>
      <ul>{LATEST.all.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}
