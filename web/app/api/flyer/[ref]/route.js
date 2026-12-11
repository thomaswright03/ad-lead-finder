import { maySeeLeadId } from '@/lib/access';
import { requireAuth } from '@/lib/auth';
import { sql } from '@/lib/db';

export const dynamic = 'force-dynamic';

// The flyer made for a lead, for signed-in people only, asked for by the lead's long random id.
// No page links here any more (Thomas, 2026-12-11: no lead is shown a flyer before paying); it stays
// so an old flyer, made before 2026-12-08, can still be opened by its address. Never with a page: a
// flyer carries its photo inside it, and reading it every few seconds with each lead used up the
// database's monthly data transfer (2026-12-10). The browser keeps it for a day; ?v= changes when
// the flyer is remade.
//
// It is HTML written by Claude, so it is served as a sandbox: its scripts run with no access to
// this site, its cookies or the sign-in, even when the address is opened on its own. Only this
// app may show it in a frame.
const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, max-age=86400',
  'content-security-policy': "sandbox allow-scripts; frame-ancestors 'self'; object-src 'none'; base-uri 'none'",
  'x-frame-options': 'SAMEORIGIN',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
};

/** @param {Request} _req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(_req, { params }) {
  await requireAuth();
  const ref = String((await params).ref || '');
  if (!/^[0-9a-f]{32}$/.test(ref)) return new Response('Not found', { status: 404 });
  const [lead] = await sql`select id, flyer_html from leads where ref = ${ref} and flyer_status = 'done'`;
  // A salesperson gets the flyers of their own leads and of leads nobody owns yet, not of someone else's.
  if (!lead?.flyer_html || !(await maySeeLeadId(lead.id))) return new Response('This flyer is no longer saved.', { status: 404 });
  return new Response(lead.flyer_html, { headers: HEADERS });
}
