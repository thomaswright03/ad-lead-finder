// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content (date, what you will notice, then everything).
export const LATEST = {
  date: 'December 8, 2026',
  frontend: [
    'Prices: the site now shows the full prices with nothing crossed out. Basic $24.99 (3 for $51.99), Quality $31.99 (3 for $64.99), Animated $47.99 (3 for $97.99). The "Sale: 40% off" banner and labels are gone.',
    'Order form: a new "Promo code" box with an Apply button, above the total. A good code shows the lower price with the regular price crossed out beside it. A wrong code shows a message and the order is not placed until it is fixed or cleared.',
    'A link ending in ?code=YOURCODE opens the order form with the code already filled in.',
    'Pay page (the link sent by text): shows the promo code, the regular price and the price being paid.',
    'The two "Fix my ad" buttons on the home page now show the Quality flyer\u2019s full price.',
    'Terms of service: one sentence added about promo codes.',
    'Delivery wording: "2 business days" is gone from the home page, the thank-you page and the terms. They now say we start the moment you pay and email the flyer as soon as it is made.',
    'Orders page: a finished flyer shows as sent without you pressing anything. The Send button is still there to send it again or with changes.',
    'Terms of service: new effective date, December 8, 2026.',
    'Home page: the label on the Quality flyer says "Recommended" in place of "Most popular".',
    'Order form: the hint under "What do you charge for it?" now says "A real number on the flyer tells people what to expect."',
    'Sign-in pages (orders and admins): after five wrong tries from the same internet address within 15 minutes, the page says "Too many wrong tries" and refuses that address for 15 minutes, even with the right password.',
    'Orders page: a 3-pack order now shows three finished flyers, and one Send goes out with all three.',
    'Privacy policy: it now gives how long each kind of record is kept (orders 2 years, businesses that never ordered 1 year, texts and permission records 5 years, the do-not-contact list 10 years), asks people not to send sensitive information, and says the material sent to Anthropic is not used to train its models. New effective date, December 8, 2026.',
    'Order form: the "Anything else we should know?" box has a line asking people not to include health, financial or ID information.',
  ],
  all: [
    'The promo code is FLYER40 and takes 40% off: $14.99, $19.19 and $28.79 for one flyer, $31.19, $38.99 and $58.79 for three. It is never shown on the site, only given to businesses you contact.',
    'To change the code, add the setting PROMO_CODE in Vercel (here and in the calling app) and in the GitHub secrets. To end it on a date, add PROMO_ENDS, for example 2027-03-31.',
    'Each order saves the code used, the regular price and the price paid. Stripe charges the price paid.',
    'A finished flyer is emailed to the customer the moment the flyer job finishes, with the picture, the video for Animated, and the caption. Nobody reviews it first. You get an email saying it went out.',
    'A 3-pack now makes three different flyers: one that leads with the customer\u2019s problem, one that leads with the price or deal, and one that leads with what the business does and where. Basic 3-packs are the plain template in three colours. All three go to the customer in one email, and nothing is sent until all three are made.',
    'Not sent by itself, and you get an email instead: an order that needs a photo, a flyer that failed, an order not marked paid, or an email that did not go through.',
    'The privacy policy\u2019s training sentence is only true once "Help improve Claude" is switched off in the Claude account the flyer maker runs on.',
    'Each order is emailed by itself only once.',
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
