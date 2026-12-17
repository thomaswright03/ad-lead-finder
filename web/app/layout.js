import { headers } from 'next/headers';
import { Suspense } from 'react';
import Live from '@/components/Live';
import RouteFx from '@/components/RouteFx';
import Fx from '@/components/Fx';
import './globals.css';
import './revamp.css';
import './alive.css';
import './start.css';
import './leadership.css';
import './bottleneck.css';
import './messages.css';
import './work.css';
import './goals.css';
import './priority.css';

export const metadata = { title: { default: 'Lead calls', template: '%s · Lead calls' }, robots: { index: false, follow: false } };
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  // The phone's address and status bars take the page's colour (components/ThemeToggle.js follows a pick).
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3f4f8' },
    { media: '(prefers-color-scheme: dark)', color: '#090b10' },
  ],
};

// Light or dark picked with the Theme button in the side menu (components/ThemeToggle.js), set
// before the page paints so it never flashes the other colours. No pick: the device's own setting.
const THEME = 'try{var m=document.cookie.match(/(?:^|; )theme=(light|dark)/);if(m)document.documentElement.dataset.theme=m[1]}catch(e){}';

export default async function RootLayout({ children }) {
  // The nonce the proxy made for this page load (lib/csp.js): without it the browser refuses the script.
  const nonce = (await headers()).get('x-nonce') || undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME }} />
      </head>
      <body>
        {/* First thing a keyboard reaches: straight past the menu to the page (every page's <main id="main">). */}
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
        <Live />
        <Suspense>
          <RouteFx />
          <Fx />
        </Suspense>
      </body>
    </html>
  );
}
