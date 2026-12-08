// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 8, 2026 (second round)',
  frontend: [
    "Home page: the example flyers (the hero, \"Our remake\", and the Basic, Quality and Animated examples) now show whole, in their 9:16 shape, at every screen size. Before, they were drawn 1,280 pixels tall and cut off at the sides. The page is much shorter on a phone, with no blank stretches.",
    "Order form: the two picture boxes are now tap-or-drop areas that show a thumbnail of each chosen picture with a × to remove it. Chosen pictures stay chosen if the order comes back with a problem.",
    "Customers now see a short order number like WAS-1001 on the thank-you page, the pay page and in emails, instead of the long internal id.",
    "Orders inbox: \"Mark paid\" opens a confirmation naming the business, the flyer and the amount, says a flyer will be made and emailed, asks your name, and the button reads \"Mark paid and make the flyer\". Who marked it and when is shown on the order.",
    "Orders inbox: a search box (order number, business, email or phone), dates like \"Tue, Dec 8, 10:22 AM\" in Arizona time, empty fields left out, and the payment state as a badge in plain words (\"Waiting for payment\" / \"Paid\"). The admin page's orders table uses the same words.",
    "Pay links and thank-you pages for an order that does not exist still show the friendly \"We couldn't find that order\" page, now with a proper \"not found\" status.",
    "Admin page settings: ADMIN_STATUS_TOKEN shows \"Too short\" with the reason when it is under 16 characters.",
    "Motion: pages fade in, the Mark paid box rises in, and chosen pictures grow in. Off for anyone who asks their device for less motion.",
  ],
  all: [
    "Order numbers come from a new column added to the orders table (existing orders are numbered too); the long id stays the private key in links.",
    "The calling app: double-tapped call outcomes are recorded once, Do Not Call numbers left the call queue, All leads pages through every lead, /admins works there too, and the status page links back to the app.",
    "Nightly database copy kept on GitHub for at least 30 days, shown on both status pages.",
    "AI quality check (golden set) grown to 11 conversations and run by itself on pull requests that change the bot, the flyer prompt or the pinned model.",
    "Automatic checks now include Python lint with a full rule set, type checks, database tests on a throwaway database, and browser tests of both apps (including the home page's example shapes).",
    "README rewritten to open with how the system runs in production. Unused code removed. Colours and font sizes come from named values.",
    "Prices and the promo code are unchanged.",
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
