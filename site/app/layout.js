import './globals.css';
import Link from 'next/link';
import { CONTACT_EMAIL, LEGAL_NAME } from '@/lib/site';
import { BUSINESS } from '@/lib/site';
import { siteUrl } from '@/lib/urls';

const DESCRIPTION = 'We remake your boosted Facebook and Instagram post into a flyer that gets calls.';
// Link previews (texts, Facebook, X): the title, the line above and app/opengraph-image.png.
export const metadata = {
  metadataBase: new URL(siteUrl({ self: true })),
  title: `${BUSINESS}: better Facebook ads for local businesses`,
  description: DESCRIPTION,
  openGraph: { type: 'website', siteName: BUSINESS, title: `${BUSINESS}: flyers that get calls`, description: DESCRIPTION },
  twitter: { card: 'summary_large_image', title: `${BUSINESS}: flyers that get calls`, description: DESCRIPTION, images: ['/opengraph-image.png'] },
};
// The site is dark only: the phone's bars and the browser's own controls (scroll bars, date and
// file pickers, autofill) are dark too.
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#0d0f14', colorScheme: 'dark' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="top">
          <div className="wrap row">
            {/* Links to the home page are not prefetched: a prefetch brings the home page's hero flyer
                preload with it, and the browser warns on every other page that it went unused. */}
            <Link href="/" className="logo" prefetch={false}>
              Wright <span>AI</span> Solutions
            </Link>
            <nav>
              <Link href="/#how" prefetch={false}>
                How it works
              </Link>
              <Link href="/#pricing" prefetch={false}>
                Pricing
              </Link>
              <Link href="/order" className="btn small">
                Order
              </Link>
            </nav>
          </div>
        </header>
        {children}
        <footer className="foot">
          <div className="wrap row">
            <span>
              © {new Date().getFullYear()} {LEGAL_NAME}. All rights reserved.
            </span>
            <span className="foot-links">
              <Link href="/terms">Terms</Link>
              <Link href="/privacy">Privacy</Link>
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
