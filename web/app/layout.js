import Live from '@/components/Live';
import './globals.css';

export const metadata = { title: { default: 'Lead calls', template: '%s · Lead calls' }, robots: { index: false, follow: false } };
export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}<Live /></body>
    </html>
  );
}
