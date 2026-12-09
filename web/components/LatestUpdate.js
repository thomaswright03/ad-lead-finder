// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (round 7: screenshot leads watched, area-code rule stated right; also PRs 48 to 50)",
  frontend: [
    "Do Not Call page (/dnc): the garbled intro sentence (with stray \"ldquo;\" and \"rdquo;\" and two opposite rules) is now one sentence: our Do Not Call subscription covers only 480, 520, 602, 623 and 928, so other numbers are called and texted like any other lead, marked \"Outside area codes\", with no registry check; screenshot leads skip the check too.",
    "Import page, \"Text a screenshot of a weak ad\" box: now states the current rule (screenshot leads skip the Do Not Call check; numbers outside our area codes are still called and texted, marked \"Outside area codes\") instead of the old \"only our area codes are called\".",
    "Status pages (/admin in both apps): a new Key row \"Leads from ad screenshots (hourly, 7 AM to 8 PM)\" with last run, next run, screenshots waiting and the last result. Down when the last run failed or was missed, Warning when a screenshot has waited over 2 hours.",
    "Call today: the big dark Pipeline strip at the top is gone; the same steps and counts are in the side menu (the menu button on a phone), so the call card starts higher and the pipeline shows once.",
    "All leads: the outside-area tag now reads \"Outside area codes\", the same words as the call card.",
    "Sign-in: a wrong password now shows \"That password didn't work. Check it and try again.\" right under the password box.",
    "Order site, order form step 2: the screenshot box and the Facebook page link box now both say up front that one of the two is needed (\"Add a screenshot of your ad, or paste your Facebook page link\"), instead of only after pressing Place order.",
    "From PR 48 (Dec 8): the Import page's \"Text a screenshot of a weak ad\" box and its \"Phones that can text screenshots\" list (owner only, with the PIN). Pictures texted from those phones become leads at the top of Call today.",
    "From PR 49 (Dec 8): numbers outside our area codes are in Call today with an \"Outside area codes\" tag on the call card, All leads has a filter for them, and the Do Not Call page lists them by area code.",
    "From PR 50 (Dec 8): screenshot leads show in Call today again (they had been left out by a missing pair of brackets in the Do Not Call filter).",
  ],
  all: [
    "Ad screenshots job: every run is now recorded in job_runs like the other jobs (success, failure or cancelled, with screenshots read, leads added and flyers made), and a failed run emails the owner through the same alert path. A run fails when Claude could not read a screenshot, or when screenshots are waiting and the CLAUDE_CODE_OAUTH_TOKEN secret is missing, so a broken token is no longer silent.",
    "Watchdog: the Ad screenshots job is now checked for missed hourly runs, and the owner is emailed (at most once a day) when a texted screenshot has waited over 2 hours between 8 AM and 10 PM.",
    "Fewer cancelled runs: the calling app starts an Ad screenshots run only when no earlier screenshot is already waiting for one, and a run keeps reading until nothing is waiting. Four pictures in a row now make one run instead of four that GitHub cancels.",
    "README and code comments now state the current area-code rule (owner decision Dec 8, PR 49): outside numbers are called and texted with a note and no Do Not Call check, screenshot leads skip the check, and first texts go out only 8 AM to 8 PM where the business is, judged by its area code.",
    "Tests: the screenshot job's counts and its failure paths (Claude failure, no ad, no saved pictures, screenshots arriving during a run), the new /admin row and run sentence, the watchdog's waiting-screenshot check, and the wording on /dnc and the Import page.",
    "Out-of-state businesses from Arizona searches (for example a 717 Pennsylvania roofer): no code change. They are already ranked after Arizona leads in Call today and tagged \"Outside area codes\"; filtering them out would go against the owner's rule that they may be called.",
    "From PRs 48 to 50 (Dec 8): leads from texted ad screenshots (leadfinder/shots.py and the hourly Ad screenshots workflow), the area-code change (outside numbers called with a note; screenshot leads skip the Do Not Call check), and the fix that put screenshot leads back in Call today.",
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
