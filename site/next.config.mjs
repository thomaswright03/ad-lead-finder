// BUILT_AT: when this version was built, shown on /admin as when it went live.
// Strict-browser instructions on every page (security check, issue 5): never shown inside another
// site's frame (clickjacking), no guessing of file types, a short referrer, and always https.
const HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // The part of a content policy that cannot break a page: no plug-ins, no changed base address, never framed (round 2).
  { key: 'Content-Security-Policy', value: "object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  // The pages use no camera, microphone, location or payment API, so the browser is told to refuse them (round 4).
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
];

export default {
  poweredByHeader: false, // no "X-Powered-By: Next.js" header: nobody needs to be told what runs here
  env: { BUILT_AT: new Date().toISOString() },
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  // The status page moved from /admins to /admin (the same page in both apps).
  async headers() {
    return [{ source: '/:path*', headers: HEADERS }];
  },
  async redirects() {
    return [
      { source: '/admins', destination: '/admin', permanent: true },
      { source: '/admins/:path*', destination: '/admin/:path*', permanent: true },
    ];
  },
};
