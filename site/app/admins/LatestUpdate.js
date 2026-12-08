// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'Order form: a new box near the bottom, "Sign your order: type your full name". The order is not placed without a first and last name. The line under it states the flyer, the price, the delivery and the refund rule.',
    'Pay page (the link sent by text): it now shows an "Order agreement" with the seller, the customer, what is sold, the price, delivery and refunds, then the same signature box. The button reads "Sign and pay".',
    'Orders page: each order shows "signed by" and the name, or "not signed".',
    'Terms of service: section 1 now says the order is signed by typing your full name and that a copy is emailed.',
  ],
  all: [
    'The typed name, the time and the terms version are saved with the order.',
    'When the order is paid, the customer gets an email with their copy of the signed agreement. The flyer follows in its own email.',
    'The agreement and section 1 of the terms print the business phone number, (623) 263-2526. To change it, edit BUSINESS_PHONE in site/lib/site.js.',
    'An order you mark paid by hand has no signature unless the customer signed on the form or the pay page.',
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card">
      <h2>Latest update <span className="muted">{LATEST.date}</span></h2>
      <h3>What you will notice</h3>
      {LATEST.frontend.length ? <ul>{LATEST.frontend.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">No frontend changes in this round.</p>}
      <h3>Everything that changed</h3>
      <ul>{LATEST.all.map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}
