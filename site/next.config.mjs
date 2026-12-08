// BUILT_AT: when this version was built, shown on /admin as when it went live.
export default {
  env: { BUILT_AT: new Date().toISOString() },
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  // The status page moved from /admins to /admin (the same page in both apps).
  async redirects() {
    return [
      { source: '/admins', destination: '/admin', permanent: true },
      { source: '/admins/:path*', destination: '/admin/:path*', permanent: true },
    ];
  },
};
