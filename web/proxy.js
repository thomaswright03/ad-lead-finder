import { NextResponse } from 'next/server';
import { gate } from './lib/publicPaths';

// Runs before every request (Next's proxy, formerly "middleware"). Anything that is not on the
// short public list in lib/publicPaths.js and carries no sign-in cookie is turned away here, before
// any page or action code runs. See that file for why.
/** @param {import('next/server').NextRequest} req */
export function proxy(req) {
  const what = gate(req.nextUrl.pathname, req.cookies.get('crm_auth')?.value);
  if (what === 'pass') return NextResponse.next();
  if (what === 'refuse') return new NextResponse('Sign in first.', { status: 401, headers: { 'cache-control': 'no-store' } });
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return NextResponse.redirect(url);
}

// The app's own built scripts, styles and optimised images never need the check (and skipping them
// keeps the number of proxy runs, which Vercel counts, low).
export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
