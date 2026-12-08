// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 8, 2026 (fourth round)",
  frontend: [
    "Order site, order form (/order): a new \"Your words on our example design\" box shows an example flyer (the made-up Dunkwell Pool Care style, marked \"Example\") that changes as the customer types their business name, what they sell, their price, their deal and their area. It shows their first chosen photo behind the words; with no photo it shows a \"Your photo goes here\" space saying a real photo of their work makes the flyer look far better. It sits beside the form on a computer (it stays in view while scrolling) and right under \"About your business\" on a phone. It is drawn in the browser only: nothing is sent while they type, and it is never their real flyer.",
    "Calling app, Call today card: the follow-up line now says what \"blank\" means, for example \"(blank = the usual wait: in 1 day after No answer, Call back later or Interested; in 2 days after Left voicemail or Sent examples)\".",
    "Calling app: the browser tab on Call today now reads \"Call today · Lead calls\", like every other page.",
    "Phones: bigger tap areas (at least 44 by 44 pixels) for the menu buttons, Sign out, \"Save the note only\", \"Edit details\" and the folded sections of a lead card, and for the questions in the order site's FAQ.",
    "Status pages (/admin in both apps): a new Key row, \"AI quality check (golden set)\", shows the latest weekly check of the bot's texts and the flyers. \"New leads found each day\" and \"Daily lead search\" now show Down when the last lead run recorded no lead count (it crashed) instead of OK. \"Database backup and restore\" now shows the nightly automatic restore test.",
  ],
  all: [
    "The 2026-12-08 outage: at 19:09 UTC a database backup made through Neon's shared (pooled) address emptied a session setting (search_path) on a shared connection, and the text bot, the lead search and the backup that used that connection failed with \"no schema has been selected to create in\". The backup was moved to Neon's direct address earlier today (#42). Now every scheduled job (lead search, text bot, flyer runs, run records) connects through the direct address with its own search_path, and the schema is always applied with search_path set, so a setting someone else leaves on a shared connection can no longer break them. A test reproduces the empty search_path.",
    "A crashed lead run is no longer reported as a success. Every workflow step now runs with pipefail, so `python ... | tee run.log` fails when Python fails. A daily lead run that finishes without its run summary is recorded as a failure, the status pages show it as Down, and the watchdog emails you.",
    "Today's hand-started lead run (19:25 UTC, the first with the newer search) found 4 leads to call, 2 outside our area codes and 3 to message by hand in 112 searches, then lost them all: Neon closed its connection during the 45-minute search, the save at the end failed, and the step still showed green. Fixed three ways: leads are now saved the moment they are found, a dropped connection reconnects and retries, and the crash would now turn the run red.",
    "Lead search: 70 minutes of searching instead of 45 (the time lead flyers used to take), and searches that came back with no ads on two or more runs go to the end of the line. Where the candidates went in today's run (1,233 ads): 165 had more than 4 ads, 143 had a page named like a person, 92 were not a local service or a blocked business type, 52 had over 5,000 likes, 48 were already checked. Loosening any of those filters is your decision (see the PR); none was changed.",
    "Lead flyers stopped: a flyer was made for every new lead (up to 15 a day on Claude Opus) although leads never see one before paying and a paid order gets its own. remake.enabled is now false, the daily run passes --no-remake, and the catch-up step was removed. Flyers for paid orders are unchanged. \"Make the flyer again\" on an older lead still works.",
    "A paid-order flyer that fails during the daily run no longer stops the lead search: it is recorded as a failed flyer run (status page row, email).",
    "Text bot: when a customer asks for a guarantee, the bot now answers honestly (\"I can't guarantee more customers, no one honestly can...\") and carries on, instead of handing off. Its send check no longer blocks a negated \"guarantee\" or \"promise\" (discount, free and percent off stay blocked either way). The golden set case \"wants a guarantee\" covers it.",
    "One list of example bot texts (tests/bot-wording.json) is now judged by both the bot's own check before sending (Python) and the calling app's check of sent texts (JavaScript), so the two rule sets can't drift apart.",
    "leadfinder/textbot.py is back under normal formatting and lint (it had been frozen).",
    "Golden set: also runs every Monday on main. Runs on main are recorded, shown on the status pages, and a failure emails you.",
    "Flyer photos: a third round of photo candidates and more photos per search before a flyer is marked \"needs photo\" (the golden pool flyer failed for lack of a passing photo).",
    "Backups: every nightly copy is now restored into a scratch PostgreSQL 18 database on the runner and every table's row count compared with the live database (read only). A short or missing table fails the run and emails you; a pass is shown as the latest restore test.",
    "Browser tests: the order site's tests (including the new example flyer) also run in WebKit, Safari's engine, at an iPhone size.",
    "GitHub Actions moved to the current action versions (checkout, setup-node, setup-python, upload-artifact v7), so the Node 20 warnings are gone.",
    "Python tests close every database connection and file; CI now fails on any ResourceWarning.",
    "README: the calling-app setup list has its own heading, the bot test page command works from any copy of the repository, the flyer section says lead flyers are off, and the backup section describes the nightly restore test.",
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
