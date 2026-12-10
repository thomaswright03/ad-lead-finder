import { notFound } from 'next/navigation';
import { addressForToken, optedOut, unsubscribe } from '@/lib/emails';
import { ensureSchema } from '@/lib/schema';

export const dynamic = 'force-dynamic';
export const metadata = { title: { absolute: 'Unsubscribe · Wright AI Solutions' }, robots: { index: false, follow: false } };

// The unsubscribe link at the end of every email to a lead (lib/emails.js). No sign-in: the long
// random id in the address is the proof. A button, not the visit itself, unsubscribes, so a mail
// program that opens links to check them cannot unsubscribe anyone by accident.
/** @param {{ params: Promise<{ token: string }>, searchParams: Promise<Record<string, string>> }} props */
export default async function Unsubscribe({ params, searchParams }) {
  await ensureSchema();
  const { token } = await params;
  const address = await addressForToken(token);
  if (!address) notFound();
  const done = (await searchParams).done === '1' || (await optedOut(address));
  async function stop() {
    'use server';
    await unsubscribe(token);
    const { redirect } = await import('next/navigation');
    redirect(`/unsubscribe/${token}?done=1`);
  }
  return (
    <main id="main" tabIndex={-1} className="login">
      <h1>Wright AI Solutions</h1>
      {done ? (
        <>
          <p>
            <b>{address}</b> is unsubscribed.
          </p>
          <p className="muted">We will not email this address again.</p>
        </>
      ) : (
        <form action={stop}>
          <p>
            Stop all emails from us to <b>{address}</b>?
          </p>
          <button className="btn primary">Unsubscribe</button>
        </form>
      )}
    </main>
  );
}
