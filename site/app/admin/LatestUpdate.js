// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (your website and phone choice on every flyer)",
  frontend: [
    "Order site, order form, step 3: a new \"Your website\" box (optional, marked recommended). It goes on the flyer, and photos of their real work there can become its background.",
    "Order site, Orders page, and calling app, an order's page (/flyers/<order>): the website, and which phone goes on the flyer (\"none\" when they asked for no phone).",
  ],
  all: [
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
