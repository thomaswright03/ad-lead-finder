import { readEvent, validContractSignature } from '@/lib/contractRules';
import { contractEvent } from '@/lib/contracts';

export const dynamic = 'force-dynamic';

// The contract app calls this when a contract is signed or its email bounces. The signature
// (CONTRACT_EVENTS_SECRET, the same in both apps) is checked before the body is read as anything.
// It sends an event again until we answer 2xx, so one we cannot use is still answered 200.
/** @param {Request} req */
export async function POST(req) {
  const raw = await req.text();
  if (!validContractSignature(raw, req.headers.get('x-contract-timestamp'), req.headers.get('x-contract-signature'))) return new Response('No', { status: 401 });
  const ev = readEvent(raw);
  if (!ev) return new Response('Not an event', { status: 400 });
  return Response.json({ ok: true, ...(await contractEvent(ev)) });
}
