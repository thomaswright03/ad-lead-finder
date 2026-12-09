// The calling app's own web address, for links in emails and texts and for Twilio's callbacks.
// Set APP_URL (or the older name CALLING_APP_URL) on the project. Without it, only production
// falls back to the live address: a preview or a local copy links to itself, never to production.
export const LIVE_APP_URL = 'https://lead-calls-parkless.vercel.app';

/** @param {Record<string, string | undefined>} [env] */
export function appUrl(env = process.env) {
  const set = env.APP_URL || env.CALLING_APP_URL;
  if (set) return set.replace(/\/$/, '');
  if (env.VERCEL_ENV === 'production') return LIVE_APP_URL;
  if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  return `http://localhost:${env.PORT || 3000}`;
}
