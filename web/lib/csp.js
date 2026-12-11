// The content policy of every page of the calling app (security check round 5, issue 8). Scripts
// run only when they come from the app itself and carry this request's nonce, a random value the
// proxy makes for each page load (proxy.js) and Next puts on its own script tags. A script slipped
// into a page by some future mistake has no nonce, so the browser refuses it.
// Pictures may come from anywhere over https (a lead's ad picture); everything else only from here.
/** @param {string} nonce @param {boolean} [dev] the development server also needs eval for its reload */
export const pagePolicy = (nonce, dev = false) =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
