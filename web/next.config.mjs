// BUILT_AT: when this version was built, shown on /admin as when it went live.
export default {
  env: { BUILT_AT: new Date().toISOString() },
  // /admins opens the status page, as it does on the order site.
  async redirects() {
    return [
      { source: '/admins', destination: '/admin', permanent: true },
      { source: '/admins/:path*', destination: '/admin/:path*', permanent: true },
    ];
  },
};
