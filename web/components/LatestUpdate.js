// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 8, 2026 (second round)',
  frontend: [
    "Call today: tapping an outcome (No answer, Left voicemail, Interested...) now disables every outcome button on the card and the one you tapped reads \"Saving…\". A double tap, a second tab or a slow connection records it once.",
    "Call today and Up next: numbers on the National Do Not Call list are no longer in the queue or in the \"to call\" count. A line under the progress box says how many were left out, with a link to the Do Not Call page, where they are listed. Leads whose number still needs a check stay in the queue with a \"Needs a Do Not Call check\" label.",
    "All leads: shows the real total (\"Showing 1–100 of 5,030 leads\") with First / Newer / Older / Last links at the bottom. The page number, search and status filter are kept in the address, and search covers every lead.",
    "Pipeline strip and side menu: \"Find leads … new today\" now counts every lead found today, with or without a phone number, the same as \"Leads found – Today\" on Results.",
    "Status page (/admin): \"← Back to Call today\" and \"Settings\" links at the top. /admins now opens it too, as on the order site.",
    "Status page: \"Database backup and restore\" shows when the latest nightly database copy was made as well as the last restore test.",
    "Settings: the status token line says plainly when ADMIN_STATUS_TOKEN is set but shorter than 16 characters. The backup card explains the nightly copy.",
    "Motion: pages fade in when you move between them, the next lead slides in after an outcome, Up next rows close the gap smoothly when one leaves, and the \"left today\" number pops when it changes. All of it is off for anyone who asks their device for less motion.",
  ],
  all: [
    "Order site (its own Latest update is on its admin page): the home page's example flyers show whole at every size, styled picture boxes with thumbnails on the order form, short order numbers (WAS-1001), a confirmation before Mark paid that records who did it, a tidier orders inbox with search, and real 404s for unknown order links. Prices and the promo code are unchanged.",
    "Call outcomes: the server also refuses an identical outcome for the same lead within 10 seconds, so attempts and the Results funnel are no longer inflated by double taps (a test checks three taps at once record one).",
    "Do Not Call: the queue, Up next and every \"to call\" count use one rule, the same one the lead card already used (a business that said yes or texted first is not held back).",
    "Nightly database copy: a new scheduled job (Database backup) saves a full copy of the database every night as a private GitHub artifact (weekday copies 7 days, Sunday copies 35 days), records the run, and emails you if a night is missed.",
    "AI quality check (golden set): grown from 4 to 11 conversations (price, discount, guarantee, angry, stop in everyday words, wrong person, full order, order without an email, a photo, a very long name, off-topic), each with what the answer must and must not say. It now runs by itself on pull requests that change the bot, the flyer prompt, the flyer skill or claude.json.",
    "Automatic checks on every pull request now also run Python lint with a full rule set (ruff.toml), type-check the apps' shared code, run the database tests on a throwaway database, and run browser tests of both apps.",
    "The README opens with how the system really runs (GitHub Actions, Neon, the two Vercel apps, the Claude Code plan token, no API key) and which secrets live where; laptop use moved to a later section.",
    "Removed code nothing used (an unused file, the unused \"Reply YES\" wording in the app, and about 45 unused exports).",
    "Colours and font sizes now come from a small set of named values in each app's stylesheet.",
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
