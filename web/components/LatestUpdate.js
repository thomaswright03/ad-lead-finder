// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 10, 2026 (security check, round 2)',
  frontend: [
    "The /admin status page (both apps) now uses its own random sign-in session, so you are signed out of /admin once and sign in again. If the calling app's database is down, /admin sign-in now says so in plain words (the status link with the token still works).",
    'Calling app, call card: "Wants to buy now" now refuses while Pause everything is on, with the same message as the texts. No order is made and no pay-link email goes out.',
    'Calling app, Do Not Call import: only the owner can replace the list now. A caller who opens that page is sent to sign in as the owner.',
    'Calling app, flyer on a lead: the "Open full size" button is gone (Download stays).',
    'Order site, "send your photo" page: a file that is not really a picture (an SVG, an HTML file renamed .jpg) is refused with "isn\'t a picture". Order form: when orders are very busy you may see "Orders are very busy right now"; nothing typed is lost.',
  ],
  all: [
    'Security (High): the page where a customer sends the photo for their flyer used to trust the file type the browser claimed, so a script hidden in an SVG could be stored and run as you when you opened it in the Orders inbox. Now every upload is judged by its first bytes, the stored type comes from the bytes, and the file route sends it as a download with a sandbox header if anything odd is already stored.',
    'Security: Pause everything now also stops the call card\'s "Wants to buy now" (no order, no email) and every email to a customer (mailCustomer).',
    'Security: the owner PIN lockout could be beaten by sending many guesses at the same instant. Guesses are now checked one at a time under a database lock, so the fifth wrong one locks, however many arrive together.',
    'Security: only the owner can replace the Do Not Call list (it was open to any signed-in caller).',
    'Security: the /admin status cookie is no longer a scrambled copy of the admin password but a random 12-hour session id (hash stored, ended on sign-out).',
    "Security: the flyer maker's Claude is now told to refuse reading /proc, /etc, /home, /var and similar places and to run no shell (a second fence beside the filtered environment). Two Golden-set cases plant hidden instructions in a customer text and in an order note, with a planted secret that must never appear.",
    'Security: unpaid order pictures are capped in total (50 MB), picture texts are capped in total (100 MB), and a number that is not a known lead keeps at most one picture per text, so nobody can fill the free database.',
    'Security: a Facebook page link with a login or a javascript: string in it is refused; both apps now send a small content-security header (no plug-ins, no changed base address, never framed); SECURITY.md has a contact address.',
    'Checked: a full scan of all git history with gitleaks 8.21.2 found no secrets.',
  ],
};

export default function LatestUpdate() {
  return (
    <section className="card latest" id="latest-update">
      <h2>
        Latest update <span className="muted">{LATEST.date}</span>
      </h2>
      <h3>Frontend changes</h3>
      {LATEST.frontend.length ? (
        <ul>
          {LATEST.frontend.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">No frontend changes in this round.</p>
      )}
      {/* The full list is long and technical: folded away until asked for. */}
      <details className="latest-all">
        <summary>Everything that changed ({LATEST.all.length} items, more technical)</summary>
        <ul>
          {LATEST.all.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
