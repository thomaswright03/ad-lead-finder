// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (flyer photos: the customer's website first, then an urgent email to you)",
  frontend: [
    "Calling app, Flyer made: each order opens its own page (/flyers/<order>). A flyer stuck on \"needs a photo\" shows what it is for, why each photo was turned down, a Google Images link with the free-to-use filter already on, the 4 steps to check a photo's licence, and an upload box with \"Make the flyer\".",
    "Calling app, a lead's page: if that lead's paid flyer needs a photo, a yellow line at the top links straight to it.",
    "Customer email when no photo fits: no longer asks them for a photo. It says we ran into an issue getting a good background photo, want the flyer to be perfect, and it may take about an hour or two; nothing for them to do.",
  ],
  all: [
    "Flyer maker, paid Quality and Animated orders without a customer photo: it first finds the business's own website (the order's website, else the Google Maps listing's), reads the home page and up to four of its gallery/project/service pages, downloads up to 12 large photos, and Claude grades them with the same four photo tests. Free stock photos are tried only if none passes (leadfinder/sitephotos.py, tests added).",
    "When nothing passes: the customer gets the \"hour or two\" email and you get an email titled \"URGENT FLYER NOTICE: <business> needs a photo\" with a link to the order's page in the calling app. Adding a photo there replaces the order's photos and starts the flyer run; the finished flyer is emailed to the customer by itself.",
    "Website photos, after the first real test (Backyard Springs Pool Services): the page about the ordered service (e.g. their green-pool-cleanup page) is read first, up to 20 photos are taken, and a clear photo of their own finished work (a clean pool they serviced) is accepted when none shows the problem; the headline still names the problem (the clean-photo backup approved Dec 8).",
    "Photo checks softened (Thomas, Dec 9: too many and too specific): the four strict tests are now three loose checks. The photo fits the service (the problem is best, their kind of work or a clean result is fine), looks real and normal, and you can tell what it is (part of it running off the edge is fine). Claude is told not to reject a good photo over details.",
    "Website photos also read the site's page list (sitemap.xml / wp-sitemap.xml), so a service page the home page doesn't link to (e.g. a green-pool-cleanup page) is still found; pages sharing the most words with the ordered service are read first, and Claude now sees all 20 photos instead of 12.",
    "After Wikimedia's first \"too many requests\" refusal, it is skipped for the rest of the run instead of being asked again and again.",
    "Wikimedia Commons calls are spaced 1.5 seconds apart: the golden run of Dec 9 was refused 136 times (\"429 Too Many Requests\") for asking too fast.",
    "Setting (optional, order site): LEADS_APP_URL, the calling app's address for the urgent email's link; it defaults to lead-calls-parkless.vercel.app.",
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
