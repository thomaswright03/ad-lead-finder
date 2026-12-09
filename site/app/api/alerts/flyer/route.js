import { flyerDone } from '@/lib/flyerDone';

export const dynamic = 'force-dynamic';

// The flyer maker calls this when it finishes an order. A finished flyer on a paid order is emailed
// to the customer straight away, once, and the owner is told. A 3-pack is finished only when all
// three flyers are made, and they go in one email. Anything else (a photo is needed, it failed)
// goes to the owner only. With flyer emails on hold (Settings), a finished flyer waits for the owner.
// It takes no secret because all it can do is that one email to the address already on the order,
// about a flyer result that really is saved there.
/** @param {Request} req */
export async function POST(req) {
  return Response.json(await flyerDone(new URL(req.url).searchParams.get('id') || ''));
}
