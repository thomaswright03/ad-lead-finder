import { siteUrl } from '@/lib/urls';

// The public pages, for search engines.
export default function sitemap() {
  const base = siteUrl({ self: true });
  return ['', '/order', '/terms', '/privacy', '/sms'].map((path) => ({ url: `${base}${path}`, changeFrequency: 'monthly', priority: path ? 0.6 : 1 }));
}
