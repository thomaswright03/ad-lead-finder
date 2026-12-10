import { unsubscribe } from '@/lib/emails';
import { ensureSchema } from '@/lib/schema';

export const dynamic = 'force-dynamic';

// One-click unsubscribe (RFC 8058): Gmail's and Outlook's own "Unsubscribe" button posts here,
// from the List-Unsubscribe header on every email to a lead (lib/emails.js). No sign-in.
/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function POST(_req, { params }) {
  await ensureSchema();
  const ok = await unsubscribe((await params).token);
  return new Response(ok ? 'Unsubscribed' : 'Not found', { status: ok ? 200 : 404 });
}
