import { flyerDone } from '@/lib/flyerDone';
import { spendJobToken } from '@/lib/jobToken';
import { logged } from '@/lib/log';

export const dynamic = 'force-dynamic';

// The flyer maker calls this when it finishes an order. A finished flyer on a paid order is emailed
// to the customer straight away, once, and the owner is told. A 3-pack is finished only when all
// three flyers are made, and they go in one email. Anything else (a photo is needed, it failed)
// goes to the owner only. With flyer emails on hold (Settings), a finished flyer waits for the owner.
// Only the flyer job may call it: the job writes a one-time token into the database and sends it
// here (lib/jobToken.js). Anyone else, and a database that cannot be read, gets 401 (round 5, issue 14).
/** @param {Request} req */
export async function POST(req) {
  if (!(await spendJobToken(req).catch(logged('alerts/flyer: spendJobToken()', false)))) return new Response('No', { status: 401 });
  return Response.json(await flyerDone(new URL(req.url).searchParams.get('id') || ''));
}
