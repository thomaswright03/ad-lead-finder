import { signedIn } from '@/lib/auth';
import { getFlyerVideo } from '@/lib/store';
import { videoResponse } from '@/lib/videoResponse';

// The animated flyer, for the orders inbox only.
/** @param {Request} req @param {{ params: Promise<Record<string, string>> }} ctx */
export async function GET(req, { params }) {
  if (!(await signedIn())) return new Response('Not found', { status: 404 });
  const mp4 = await getFlyerVideo((await params).id, Number(new URL(req.url).searchParams.get('n') || 1));
  if (!mp4) return new Response('Not found', { status: 404 });
  return videoResponse(req, mp4, 'video/mp4', { 'Cache-Control': 'private, max-age=60' }); // byte ranges, for iPhone Safari
}
