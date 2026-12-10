// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 9, 2026 (security check, round 1: fixes 1 to 9)',
  frontend: [
    'Calling app Settings, and the order site\'s /admin page: a new "Pause everything" card with one button (Pause everything / Resume everything). While paused, no text goes out, the order form takes no new order, no payment page opens, finished flyers wait for you, and the scheduled runs do nothing. Payments already made are still recorded.',
    'Calling app, Settings: a new "Signed-in browsers" card with a "Sign out everywhere" button. It signs every browser out of the app, this one included, and sends you to the sign-in page.',
    'Everyone is signed out once when this goes live and signs in again with the same password. "Sign out" now really ends the session.',
    'Order site, order form: someone who sends more than 10 orders in an hour from one connection now sees "Too many orders from this connection in the last hour" at the top of the form. Everything they typed stays in the boxes.',
  ],
  all: [
    'Security: the flyer maker and the ad-screenshot reader (Claude) now run with only their own Claude login. They no longer receive the database address, the email key or any other secret, so text a stranger types on the order form cannot lead them to reveal one.',
    'Security: the public order form accepts at most 10 orders an hour from one internet address. Website orders that were never paid are deleted with their pictures after 7 days; orders made on a call or by text are kept.',
    'Security: sign-in cookies used to be a scrambled copy of the password and lasted 30 days no matter what. Now each sign-in gets its own random session, stored (hashed) in the database with an expiry. The cookie reveals nothing about the password, signing out ends the session, and the name shown on texts and calls comes from the session, not from a cookie that could be edited. When a person sets a new password, their sessions end. The same applies to the order inbox on the order site.',
    "Security: both apps now send browser safety headers on every page: not allowed inside another site's frame (stops click-tricking), no file-type guessing, a short referrer, and always-secure (https). Nothing looks different.",
    'Safety: the emergency switch above is one setting in the database that the apps and every scheduled job (text bot, flyer maker, lead finder, screenshot reader) check first, so it works at once with no redeploy. Runs that stop for it are recorded as Paused, not as failures. If the switch cannot be read, texts and orders stop.',
    'Security: the nightly database backup now refuses to save an unencrypted copy. Until the BACKUP_PASSPHRASE secret is added in GitHub, the backup run fails with a clear message and you are told. Also added: weekly Dependabot checks for out-of-date dependencies, and a SECURITY.md with how to report a problem, the emergency switch and how to rotate a secret.',
    'Security: the flyer maker and the lead finder no longer fetch web addresses that point at private or internal places (for example 169.254.169.254, localhost or 10.x addresses). This covers the website a customer types on the order form, links in ads, and every redirect along the way.',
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
