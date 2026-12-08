// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 8, 2026 (round 5a: lead finder, and the new call card)",
  frontend: [
    "Call today, the lead card: it now shows only the business name, a big Call button with the phone number, and a link to the company's ads. Under that are two cards, Answered and Didn't Answer. Answered opens: Wants to buy now, Interested, Not Interested, Wrong Number, AI/Robot answered, DO NOT CONTACT AGAIN. Didn't Answer opens: Disconnected Number, Rang and no answer, Didn't ring (straight to voicemail). Each button says in one line what it does. The \"Text them\" step is gone from the card: all texts are the bot's. The script, the ad's picture, tags, edit details and history are folded under \"More about this lead\".",
    "Call today, \"Interested\": tapping it hands the lead to the bot, and the first text (\"Hey is this ...?\") goes out at once. Who tapped it and when is kept as the record that they said yes to texts on the call.",
    "Call today, \"Wants to buy now\": opens an order form on the card (which flyer, their email, what it advertises, price and deal to show). \"Create pay link\" saves the order, emails the customer their pay link and shows the link with a Copy button. The card stays on that lead until you press Done. They pay on Stripe's page; a card number typed into the form is refused.",
    "Status pages (/admin in both apps), Key group: the row \"Daily lead search (Meta Ad Library)\" is now \"Lead search, twice a day (Meta Ad Library)\". Its next expected run is 6:17 AM or 2:17 PM, whichever comes next, and it shows Down (\"Missed\") when either run is more than 3 hours late.",
    "Status pages (/admin in both apps), Important group: \"New leads found each day\" now adds up a day's runs against the daily target of 20, for example \"Yesterday: 22 leads to call, daily target 20 met. Today so far: 6 leads to call from 1 run; the next run starts Dec 9, 2:17 PM.\" It turns Warning only when a whole day (after its 2:17 PM run) ended below the target, not after a slow morning run.",
    "Calling app, lead card: the line \"Number found in ...\" can now also say \"website\" (read off the business's own website), \"other ad\" (another of its ads) or \"call button\" (the ad's Call now button).",
  ],
  all: [
    "Call outcomes: new \"AI/Robot answered\" (comes back tomorrow and counts toward the five tries) and \"Disconnected Number\" (leaves the queue like a wrong number). \"Call back later\", \"Sent examples\" and \"Sold\" are no longer buttons on a call lead. A lead whose number may not be called (outside our area codes, or its Do Not Call check is due) can only be closed: Not Interested, Wrong Number, DO NOT CONTACT AGAIN.",
    "An order taken on a call is saved like an order taken by text (source \"call\", with the lead and who took it), at the price with the caller's promo code. The lead gets the \"Pay link sent\" tag, so it shows under Pay, and you get the \"Order agreed\" email. When the daily run sees a paid order from a lead's number, the lead is now marked Sold and stops coming back into the call queue.",
    "Lead search runs twice a day, at 6:17 AM and 2:17 PM Phoenix (a second schedule in daily-leads.yml). A company already checked is never looked at again, so the second run reaches new ones. The daily target (20 leads to call) is per day: both runs are added up. The run log, the run record, the status pages and the emails all use the day's total, and a shortfall is emailed once, after the 2:17 PM run, as one line for the day. The times are written in three places (the workflow, the status pages, the lead finder) and a test fails if they ever disagree.",
    "Wider lead filters (your decisions of 2026-12-08): a company may now run up to 9 active ads (fewer than 10; it was fewer than 5), and its longest ad may have been up 7 to 730 days (it was 10 to 300). A week shows it is paying on purpose rather than testing (Meta's own learning period is about a week); up to two years because an ad left unchanged that long is exactly the tired ad we sell a new one against. The search asks the Ad Library for the same 7-730 day window. The 34 keywords across 25 cities are unchanged.",
    "Person-named pages: only a page whose name is nothing but a person's name is dropped (\"Mike Johnson\", \"Liz Garcia\", \"John Q. Smith\"). A name that looks like a business is kept, whatever Facebook's category says: a trade or business word (\"Johnson Pool Care\", \"Mike Johnson Plumbing\"), a possessive (\"Mike's\"), LLC, Co, Inc, Services, a title (Dr., DDS), \"&\", digits, one word or four or more words. Facebook's \"Profile\" category alone no longer drops a page either (many one-person trades advertise from a profile). Over 70 example names are tested both ways.",
    "Phone numbers: before opening the company's Facebook page, the lead finder now also reads the number from the company's other active ads (already loaded, no extra request), a Call now button whose link is the number, and the website its ads link to (the site's listed phone, its tap-to-call link or a number written on the page, then its contact page). The website is a plain web request, so Facebook's login wall on GitHub's runners can't stop it. The Facebook page lookup still runs after it, and Google Places only with a key, as before. A lead still needs a phone number. Each run's log now ends with where the numbers came from and how the website and Facebook-page lookups went, so the next runs show how much each one finds.",
    "What we found about the Facebook page from GitHub's runners: it is not always blocked. The 19:25 UTC run on Dec 8 read 3 numbers off Facebook pages and the Dec 7 morning run 1 (with 1 login wall). The Ad Library data the lead finder reads has, as far as we can tell, no phone field of the page's own, and Google's business listings need a paid key (GOOGLE_PLACES_API_KEY, already supported if you ever add one), so neither was added.",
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
