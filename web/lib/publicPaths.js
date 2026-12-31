// Deny by default (security check round 4, issue 9). Every page, action and route still checks the
// sign-in itself (requireAuth and friends), but a new one that forgets is no longer open to the
// world: proxy.js turns away any request without a sign-in cookie unless its path is listed here.
// The cookie is only looked at for its shape here; whether it is a live session is decided, as
// before, by the page or action against the database.

// Paths anyone may open without the calling app's sign-in. Each has its own check, named beside it.
const PUBLIC_EXACT = [
  '/login', // the sign-in page itself
  '/owner', // the owner's own sign-in page (password, then an emailed code)
  '/forgot', // forgot password (rate limited, same answer for everyone)
  '/admin', // the status page: its own login and cookie (lib/adminAuth.js)
  '/admins', // old address of /admin (redirect)
  '/api/watchdog', // one-time job token, or CRON_SECRET
  '/api/telnyx', // Telnyx's Ed25519 signature (lib/telnyx.js)
  '/api/contract-events', // the contract app's signature (lib/contractRules.js)
  '/favicon.ico',
  '/icon.png',
  '/apple-icon.png',
  '/robots.txt',
];
const PUBLIC_PREFIXES = [
  '/reset/', // one-time reset link
  '/join/', // one-time setup link
  '/unsubscribe/', // a lead's unsubscribe link (signed token)
  '/admin/', // status page and its login (own cookie)
  '/admins/',
  '/api/twilio/', // Twilio's signature
  '/api/email/', // Resend's signature, or a signed unsubscribe token
  '/api/bot/', // one-time job token
  '/api/adpic/', // a lead's own Facebook ad picture for Twilio: long random token, Facebook ad campaign leads only
  '/api/sample/', // a sample flyer made for one Facebook Campaign 3.0 lead, for Twilio: long random token, that campaign only
  '/_next/', // the app's own scripts and styles
];
// Plain files from public/ (pictures, fonts). No page or action has an address ending like this.
// mp4, mp3: the example videos and the voice message texted to leads (public/examples) must load for Twilio, which has no sign-in.
const STATIC_FILE = /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|css|map|txt|webmanifest|mp4|mp3)$/i;

/** @param {string} path the request's path, without the query */
export function isPublicPath(path) {
  const p = String(path || '/');
  if (PUBLIC_EXACT.includes(p)) return true;
  if (PUBLIC_PREFIXES.some((pre) => p.startsWith(pre))) return true;
  return STATIC_FILE.test(p) && !p.startsWith('/api/');
}

/** The session cookie as lib/auth.js writes it: 32 random bytes in base64url. @param {unknown} value */
export const looksSignedIn = (value) => /^[\w-]{43}$/.test(String(value || ''));

/**
 * What the proxy does with a request: 'pass', 'login' (send the browser to sign in) or 'refuse'
 * (an /api address: a plain 401).
 * @param {string} path @param {unknown} cookie the crm_auth cookie's value @param {unknown} [ownerCookie] the crm_owner cookie's value
 * @returns {'pass' | 'login' | 'refuse'}
 */
export function gate(path, cookie, ownerCookie) {
  if (isPublicPath(path) || looksSignedIn(cookie) || looksSignedIn(ownerCookie)) return 'pass';
  return String(path).startsWith('/api/') ? 'refuse' : 'login';
}
