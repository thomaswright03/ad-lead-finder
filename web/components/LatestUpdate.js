// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 9, 2026 (round 11 fixes: paid flyers checked against the order, phone choice on the order form)',
  frontend: [
    'Order form, step 4: a new question, "Which number goes on your flyer?" (the mobile number above, a different business number, or no phone). The example flyer and the agreement line show the number that will be printed, and the order agreement lists it under "On your flyer".',
    'Order form: pressing "Continue to payment" again after the payment page failed to open now updates the order already saved, so one customer gets one order and one WAS number however many times they press.',
    'Order form: pictures you picked stay chosen when the order comes back with a problem; if a browser ever clears them, each picture box says "Please add your pictures again".',
    'Order site, Orders page: a flyer that does not match its order is marked "Held" with each mismatch listed (for example a deadline the customer never gave, or another area), is not emailed by itself, and can be sent as it is or made again.',
    'Order site, Orders page: a new "This week\'s flyers" box at the top lists the newest paid flyers with what the customer ordered beside each one and a passed / held mark, plus the week\'s pass rate.',
    'Calling app on a phone: the menu button has its own space, the page name starts after it, the tabs sit on their own row below, and the closed menu no longer shades the left edge of the page.',
  ],
  all: [
    'Flyer maker: every paid flyer is now checked in code before it is emailed (leadfinder/factcheck.py). Every money amount, percentage and date must come from the order; the area, phone and website must be the order\'s own (or absent when the customer asked for none); and no promise the order didn\'t make (same day, guaranteed, licensed, years in business...). If the look-and-fix pass says it added or changed a fact, that counts too. Any problem holds the flyer and emails the owner "Flyer ... is held: it doesn\'t match the order" with the list. Tested with the first live order\'s mistakes ("Book by Wed, Dec 23", "Middle Tennessee").',
    "Database: orders get a flyer_check column (the fact check's result) and the flyer maker's notes start with the result.",
    'Website orders save flyerPhone like orders taken by text, so the flyer maker prints the number the customer chose.',
    'Texting bot kill switch: new automated tests prove that with the bot Off or on Drafts only nothing is sent, that switching away from On turns every queued text back into a draft, and that a bot run with the bot Off writes nothing and asks Claude nothing.',
    'Lead finder: companies whose ads are all video are kept (a video\'s preview frame stands in as the picture); the run log counts "no image" apart from "video only, video ads off".',
    "Status pages (/admin): a local or test copy no longer asks the live apps for their status; outside production the other app's row says its address is not set.",
    'Tests: every Postgres connection a test opens is closed, and CI now fails on a connection left open. Unused exports removed from both apps.',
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
