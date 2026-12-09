// Made by scripts/sync-shared.mjs from shared/urls.js at the top of the repository. Do not edit here:
// change shared/urls.js and run `node scripts/sync-shared.mjs`. A test fails when this copy differs.
// The two apps' web addresses, for links in emails, texts and pages, and for Twilio's callbacks.
// One place for both apps (copied into web/lib and site/lib by scripts/sync-shared.mjs).
//   Calling app: APP_URL (older names CALLING_APP_URL, LEADS_APP_URL)
//   Order site:  SITE_URL
// Without a setting, only production falls back to the live address. A preview or a local copy
// links to itself (its own Vercel address) or to localhost, never to the production apps.
export const LIVE = { app: 'https://lead-calls-parkless.vercel.app', site: 'https://wrightaisolutions.org' };

const trim = (u) => String(u).replace(/\/$/, '');

/**
 * @param {'app' | 'site'} which
 * @param {{ self?: boolean, env?: Record<string, string | undefined> }} [opts] self: the code runs in that app
 */
function urlOf(which, { self = false, env = process.env } = {}) {
  const set = which === 'app' ? env.APP_URL || env.CALLING_APP_URL || env.LEADS_APP_URL : env.SITE_URL;
  if (set) return trim(set);
  if (env.VERCEL_ENV === 'production') return LIVE[which];
  if (self && env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  return which === 'app' ? `http://localhost:${self && env.PORT ? env.PORT : 3000}` : `http://localhost:${self && env.PORT ? env.PORT : 3001}`;
}

/** The calling app's address. @param {{ self?: boolean, env?: Record<string, string | undefined> }} [opts] */
export const appUrl = (opts) => urlOf('app', opts);
/** The order site's address. @param {{ self?: boolean, env?: Record<string, string | undefined> }} [opts] */
export const siteUrl = (opts) => urlOf('site', opts);
