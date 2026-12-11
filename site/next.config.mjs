// BUILT_AT: when this version was built, shown on /admin as when it went live.
// Strict-browser instructions on every page (security check, issue 5): never shown inside another
// site's frame (clickjacking), no guessing of file types, a short referrer, and always https.
const HEADERS = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Everything loads only from this site (pictures also over https and from the browser itself); no
  // plug-ins, no changed base address, never framed. Scripts must come from this site: a script from
  // any other address is refused, and so is eval. Inline scripts are still allowed, because the public
  // pages are built once and served as files, so they cannot carry a per-request nonce the way the
  // calling app's pages do (round 5, issue 8; SECURITY.md says what that leaves open).
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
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
