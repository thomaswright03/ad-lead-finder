// BUILT_AT: when this version was built, shown on /admin as when it went live.
export default {
  env: { BUILT_AT: new Date().toISOString() },
  // A photo for a stuck flyer is uploaded on /flyers/<order id> (shrunk in the browser first).
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  // /admins opens the status page, as it does on the order site.
  async redirects() {
    return [
      { source: '/admins', destination: '/admin', permanent: true },
      { source: '/admins/:path*', destination: '/admin/:path*', permanent: true },
    ];
  },
};
