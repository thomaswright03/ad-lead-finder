// BUILT_AT: when this version was built, shown on /admin as when it went live.
// Strict-browser instructions on every page (security check, issue 5): never shown inside another
// site's frame (clickjacking), no guessing of file types, a short referrer, and always https.
const HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // The part of the content policy that holds for every answer. Pages get the full policy, with the
  // script rule and its per-request nonce, from proxy.js (lib/csp.js; round 5, issue 8).
  { key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  // The pages use no camera, microphone, location or payment API, so the browser is told to refuse them (round 4).
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
];

export default {
  poweredByHeader: false, // no "X-Powered-By: Next.js" header: nobody needs to be told what runs here
  env: { BUILT_AT: new Date().toISOString() },
  // A photo for a stuck flyer is uploaded on /flyers/<order id> (shrunk in the browser first).
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  // /admins opens the status page, as it does on the order site.
  async headers() {
    // /api/flyer/ sets its own: a flyer is shown in a frame on this app's own pages (app/api/flyer).
    return [{ source: '/:path((?!api/flyer/).*)', headers: HEADERS }];
  },
  async redirects() {
    return [
      { source: '/admins', destination: '/admin', permanent: true },
      { source: '/admins/:path*', destination: '/admin/:path*', permanent: true },
    ];
  },
};
