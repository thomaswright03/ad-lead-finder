// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 7, 2026',
  frontend: [
    'Prices: the site now shows the full prices with nothing crossed out. Basic $24.99 (3 for $51.99), Quality $31.99 (3 for $64.99), Animated $47.99 (3 for $97.99). The "Sale: 40% off" banner and labels are gone.',
    'Order form: a new "Promo code" box with an Apply button, above the total. A good code shows the lower price with the regular price crossed out beside it. A wrong code shows a message and the order is not placed until it is fixed or cleared.',
    'A link ending in ?code=YOURCODE opens the order form with the code already filled in.',
    'Pay page (the link sent by text): shows the promo code, the regular price and the price being paid.',
    'The two "Fix my ad" buttons on the home page now show the Quality flyer\u2019s full price.',
    'Terms of service: one sentence added about promo codes.',
  ],
  all: [
    'The promo code is FLYER40 and takes 40% off: $14.99, $19.19 and $28.79 for one flyer, $31.19, $38.99 and $58.79 for three. It is never shown on the site, only given to businesses you contact.',
    'To change the code, add the setting PROMO_CODE in Vercel (here and in the calling app) and in the GitHub secrets. To end it on a date, add PROMO_ENDS, for example 2027-03-31.',
    'Each order saves the code used, the regular price and the price paid. Stripe charges the price paid.',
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
