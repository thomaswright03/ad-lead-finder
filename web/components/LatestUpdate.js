// "Latest update": what changed in the most recent round of work, for a quick review without
// reading code. Each round REPLACES this content: the date, the frontend changes first (what you
// will see and where), then everything that changed.
export const LATEST = {
  date: 'December 11, 2026 (security fixes after the round 4 grade)',
  frontend: [
    'My profile: saving your email, phone or how you are paid now asks for your current password. When the email or phone changes, the old email gets a notice and your other browsers are signed out.',
    'PIN boxes now take 4 to 8 digits, so a longer PIN can be set in Vercel (six or more is better). Nothing changes until you set one.',
    'Ask AI says so and does nothing while Pause everything is on.',
    'A salesperson can no longer open the picture or flyer of a lead that belongs to someone else, even with its direct link.',
    'Emails: a reply that cannot be confirmed as really coming from the lead (and does not answer one of our emails) is kept unread with a note on the lead, and the bot does not answer it. A request to stop emails is still honoured.',
  ],
  all: [
    'Owner sign-in: wrong tries at the app password are now also counted for everyone together (20 in 15 minutes close the owner sign-in for 15 minutes; signed-in browsers keep working). With a new OWNER_NAME setting in Vercel, the app password only works under that one name.',
    'Every sign-in result (ok, wrong, locked) writes one line to the server log, without the password. When a sign-in or the PIN locks, the owner gets one email.',
    'Deny by default: a new proxy (web/proxy.js, list in lib/publicPaths.js) turns away any request without a sign-in cookie unless its address is on a short public list. A test (test/guards.test.mjs) fails when a page, route or action has no sign-in check of its own.',
    "Incoming email: the sender is checked with Resend's SPF, DKIM and DMARC result (lib/emailInbound.js senderProven).",
    "Pause everything: once the switch has been used, only a plain 'off' means running (a damaged value counts as paused), in both apps and the jobs. Ask AI checks the switch in the app and in its GitHub run.",
    "One-time job tokens are stored as a hash (lib/botToken.js), and the daily check's secret is compared in constant time.",
    "The flyer maker's read fence now names every top-level folder of the runner except its own work folder. It is still a block list: running it with no secrets nearby is a separate change that needs a real flyer run to prove.",
    'Claude Code is installed in the GitHub jobs with the secrets taken out of that step.',
    'Order site: the hourly order limit refuses when it cannot be read; the promo box allows 20 checks in ten minutes per address. Both apps send a Permissions-Policy header and no longer send X-Powered-By.',
    'The flyer job no longer prints an order\'s id in its run log (the id opens that order\'s pay, thank-you and photo pages). Logs name an order by its customer number (WAS-1001) instead, and an id inside an error message is taken out.',
    'Not changed here (needs you): separate database logins in Neon, branch protection for administrators, and the public backups and lead lists that come from the repository being public.',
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
