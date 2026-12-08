// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 8, 2026 (round 6a: lost leads, call holds, honest first messages)",
  frontend: [
    "Call today, two callers at once: the lead you have open in Call today is now held for you for 15 minutes (or until you tap what happened), so the other caller is given the next business instead of the same one. If they open your lead anyway, its card shows a \"Being called by <name>\" tag and a note to wait. The hold lets go by itself.",
    "No phone number page: the ready-to-paste first messages no longer offer a free mock-up, redesign or sample of the business's ad (we never send one). They now offer examples of our flyers and mention the promo code. Messages already saved on open leads were rewritten the same way.",
    "Text script \"1. Straight pitch\" (Texts page): the weak point is now one plain sentence (for example \"There isn't an offer in it, and an offer is usually what gets people to call.\") instead of the internal list (\"short post text, mostly ALL CAPS, no offer\").",
    "Status pages (/admin in both apps), \"New leads found each day\": now shows each run's count (\"Per run: 6:17 AM 0, 2:17 PM 3.\") and, on a day short of the target, the filters that removed the most companies (\"Removed most: ...\"), so you can see whether a change helped and which filter to loosen.",
    "Calling app, from PR 46 (merged earlier today): the simpler call card (Answered / Didn't Answer), Wants to buy now with a texted pay link, the 10-second Undo bar, and the Calling section on Results.",
  ],
  all: [
    "Lost leads come back: the Dec 8 19:25 UTC run marked nine businesses as checked (Drop-a-Top Tree Service, Best Choice Exteriors, Peron Tree Service, Tru Craig Storage, Cruzs Handyman Services, A&A Drywallers, Marvic Contractors, Arizona Energy Products and Rain Gutters, Adam's Moving & Hauling) and then crashed before saving them. A one-time repair in the database schema, applied by the next lead run or app start, forgets the \"checked\" mark of every company marked as a lead before Dec 8, 9:15 PM UTC that has no saved lead, so the next runs find and save them again. It runs once only, so a lead you delete later stays deleted.",
    "It cannot happen again: a company is now marked as a lead (never checked again) only if its lead is really saved in the database, and the optional AI-judged path now saves a lead before marking it.",
    "By-hand messages: new wording in config.example.yaml and the lead finder's defaults; a test checks no template mentions a mock-up, redesign, sample, preview or anything free, and that the one-time rewrite uses the same words.",
    "Text scripts: every stored weak point (short post text, mostly ALL CAPS, no offer, phone only in the image, no button) has its own natural sentence; anything else is left out. A test fills every script for all 32 combinations and checks no internal phrase appears and every sentence starts with a capital.",
    "Call holds: two new lead columns (held_by, held_until), added the usual safe way. A hold is taken in one database statement, so two callers opening Call today at the same moment always get different leads; logging an outcome clears it. Tested against a throwaway database.",
    "Lead finder log: each run now ends with the three filters that removed the most companies. No filter settings were changed.",
    "From PR 45 (merged earlier today): phone numbers can now also come from Google Maps (Thomas's free gosom scraper, run on GitHub's runners), replacing the paid Google Places lookup.",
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
