// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: "December 9, 2026 (round 10 fixes: \"promo code\" wording, old Basic pay links, small polish)",
  frontend: [
    "Order form, step 2 (Thomas, Dec 9): each step title now sits inside its card instead of cutting into the border; the screenshot and Facebook-link hints no longer repeat the same sentence (the link box reads \"Or your Facebook page link (if you have no screenshot)\"); \"Up to 2/4\" said once; \"before-and-afters\" no longer breaks across lines.",
    "Order site, thank-you and pay pages (and the paid email): for an order with no photo, the text now matches the photo flow. We look on their website first, then free libraries; if nothing fits, it may take an hour or two longer and there is nothing for them to do (it no longer says we will ask them for a photo). Seen on the first live order of Dec 9 (WAS-1005).",
    "Order site: an old Basic order's pay link opens again (Basic can no longer be picked for a new order); the order form shows \"That code is not valid\" once, not twice.",
    "Calling app, Settings: the heading no longer repeats \"Settings / Settings\"; the Database backup card says each night's copy is restore-checked automatically (a test by hand in Neon is optional).",
    "/admin (both apps): when one app can't read the other's status, the row says what to do in plain words (for example, make ADMIN_STATUS_TOKEN the same in both Vercel projects) instead of a bare error number.",
  ],
  all: [
    "Flyer maker, after the first live order (WAS-1005, Dec 9): the look-and-fix pass may no longer add, remove or change a fact (it had added \"Book by Wed, Dec 23\" on its own); paid flyers carry no promise the form does not make (\"gone today\", \"same day\"); the area is written exactly as on the form in both flyer and caption, and the caption's call to action matches the button. The finished-flyer checklist no longer asks for a deadline.",
    "Texts and the bot say \"promo code\" every time the code is named (\"with promo code FLYER40\", \"with your promo code\"), as the owner's rule requires.",
    "The bot's own check and the calling app's check now block the word \"sale\" about our prices; a customer's own sale may still be repeated back for their flyer. Tests and the shared wording list cover both sides.",
    "Stripe: a paid checkout that matches no order (or not the order's current checkout) now emails the owner \"Stripe payment not matched to an order\" instead of being ignored.",
    "README: the photo section describes the three loose checks and today's needs-photo flow (customer told it may take an hour or two, URGENT FLYER NOTICE to the owner).",
    "Small clean-up: two unused Python names renamed.",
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
