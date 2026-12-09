import { siteUrl } from '@/lib/urls';

// Search engines may list the public pages; order, payment and owner pages stay out.
export default function robots() {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/orders', '/pay/', '/photo/', '/thanks', '/login', '/api/'] },
    sitemap: `${siteUrl({ self: true })}/sitemap.xml`,
  };
}
