// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (round 9: no lead flyers before payment, signed price = charged price)",
  frontend: [
    "Calling app, a lead's page: the \"Make the flyer again\" button is gone. A lead never gets a flyer before paying; paid orders keep their own \"Make the flyer again\" on the order site's Orders page.",
    "Order site, order form: a typed promo code (for example FLYER40) now updates the price by itself a moment after typing, without pressing Apply, so the \"Typing your name signs the order agreement\" line always shows the price that will be charged. If a code is still being checked when you press the button, the order is held and you are shown the new price first.",
    "Order site, thank-you page with payments not connected: one clear message (\"Your order is saved\", no card charged, flyer made once paid) instead of saying both \"paid\" and \"no card was charged\".",
  ],
  all: [
    "No lead flyers anywhere: the lead page button, its server action and the Daily leads workflow's \"remake\" job are removed; python -m leadfinder.remake now does nothing while remake.enabled is false (only --force, by hand, overrides it). Tests cover both.",
    "Signed price = charged price: the order form sends the price shown in the agreement line, and the server refuses an order whose signed price differs from the price it would charge (unit test and browser test added).",
    "Flyer photos: proven search phrases for hard trades run first (pool: \"green pool\", \"algae pool\", \"dirty swimming pool\", \"neglected pool\"...), and each phrase is also searched on Wikimedia Commons and, with an optional free PEXELS_API_KEY secret, on Pexels. Aimed at the golden set's pool order that found no usable photo; one Golden set run will prove it.",
    "A lead's \"days running\" is now its longest-running active ad (what qualified it), not the age of the sample ad (unit test added).",
    "Cleanup: the unused --flyers option and flyer code in the ad screenshots job were removed; comments and the README now say video advertisers are allowed and screenshot leads get no flyer.",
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
