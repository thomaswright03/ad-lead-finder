// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (Basic flyer removed, Animated now $42.99, your website and phone choice on every flyer)",
  frontend: [
    "Order site: the Basic flyer is gone. The home page, prices and order form show only Quality and Animated (two columns now). Animated is $42.99 (3-pack $86.99).",
    "Order site, order form, step 3: a new \"Your website\" box (optional, marked recommended). It goes on the flyer, and photos of their real work there can become its background.",
    "Order site, Orders page, and calling app, an order's page (/flyers/<order>): the website, and which phone goes on the flyer (\"none\" when they asked for no phone).",
  ],
  all: [
    "Prices (Thomas, Dec 9): Basic removed; Animated $42.99, 3-pack $86.99 (two singles plus $1, as before). The promo code still takes 40% off: $25.79 and $52.19. Quality unchanged ($31.99 / $64.99; $19.19 / $38.99 with the code). A test now checks every promo price is the full price less 40%.",
    "Texting bot and text 2: two examples now (a Quality picture and the Animated video), \"Here are two examples of what we make\"; the bot offers only Quality or Animated, and offers Quality if someone asks for Basic. \"Flyers from $19.19\" is the new lowest price.",
    "Old Basic orders already placed are still made and delivered as before; a new Basic order cannot be placed.",
    "Texting bot (Thomas, Dec 9): with the email question it now also asks for their website (not required, asked once) and whether the number they are texting from should go on the flyer. No answer means this number; \"no\" means no phone on the flyer; another number they give is used instead.",
    "The bot's order now carries \"website\" and \"flyerPhone\"; a text order saves both. \"phone\" stays the number they text from, so nothing else about the lead changes.",
    "Flyers from today on: Quality and Animated flyers put the website small in the footer under the business name, and show no phone when they asked for none; Basic flyers show the website under the phone (or alone, with \"Visit us\", when there is no phone). Captions follow the same rule.",
    "The bot may repeat a customer's own website back to them; every other link in a bot text is still blocked (both the bot's check and the calling app's).",
    "A website typed on the form or by text is also where the flyer maker looks first for background photos.",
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
