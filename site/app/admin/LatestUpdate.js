// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 8, 2026 (third round)",
  frontend: [
    "New page for sending a photo (/photo/<order id>): when a paid Quality or Animated flyer needs a real photo, the customer gets an email linking here. They choose a photo with the same picture box as the order form, and the flyer is made again with it. The page says plainly when the photo is no longer needed (already delivered, not paid yet).",
    "Thank-you and pay pages: when a Quality or Animated order has no photo yet, they no longer say \"usually 2 to 15 minutes\". They explain that the flyer may need a photo and that an email will say how to send one.",
    "Home page: the hero flyer no longer asks the browser to preload it on every page, so /order has no preload warning.",
    "Spacing: every padding, margin and gap now comes from one spacing scale (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80px), so a few gaps moved by a pixel or two.",
  ],
  all: [
    "Paid orders that need a photo: the customer is emailed straight away with a link to send one (the owner alert says the customer was asked). Sending a photo saves it on the order and starts the flyer again, with the same size and count limits as the order form.",
    "Payments: if Stripe doesn't answer within 10 seconds, the customer sees \"We saved your order but couldn't open the payment page, and nothing was charged\", and the order stays saved and unpaid. Resend emails give up after 20 seconds and GitHub starts after 10.",
    "Type checking now covers app/ as well as lib/, with strict null checks, and CI runs it.",
    "The calling app: numbers outside our five area codes are saved but never called or texted, and are counted by area code on /dnc. All leads is a list of cards on a phone. Failed flyers have a \"Make the flyer again\" button. Leads tried 5 times with no answer leave the queue. Its status page has a new Important \"Texts to leads go out\" row.",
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
