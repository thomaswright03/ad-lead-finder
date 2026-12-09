import { signedIn } from '@/lib/auth';
import { getFlyerVideo } from '@/lib/store';

// The animated flyer, for the orders inbox only.
/** @param {Request} req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const mp4 = await getFlyerVideo((await params).id, Number(new URL(req.url).searchParams.get('n') || 1));
  if (!mp4) return new Response('Not found', { status: 404 });
  return new Response(mp4, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=60' } });
}
