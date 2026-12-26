import { NextResponse } from 'next/server';

// ---------------------------------------------------------------------------
// TaulCam — edge middleware.
// 1. Page auth gate: no session cookie → bounce app pages to /login.
//    (Real session validation still happens server-side per page/API — this is
//    the fast UX layer, not the security boundary.)
// 2. Security headers on every response.
//    Note: no X-Frame-Options — the sandbox preview panel embeds the app.
// ---------------------------------------------------------------------------

const PROTECTED_PAGES = [
  '/flocks',
  '/analyzer',
  '/scan-fecal',
  '/scan-audio',
  '/eggs',
  '/fcr',
  '/vaccines',
  '/reports',
  '/sheds',
  '/settings',
  '/team',
  '/admin',
  '/weather',
];

const AUTH_PAGES = ['/login', '/register'];

const PUBLIC_PAGES = ['/pricing'];

function isProtected(pathname) {
  if (PUBLIC_PAGES.includes(pathname)) return false;
  if (AUTH_PAGES.includes(pathname)) return false;
  return PROTECTED_PAGES.includes(pathname) || PROTECTED_PAGES.some((p) => p !== '/' && pathname.startsWith(p + '/'));
}

function withSecurityHeaders(res) {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // camera + microphone stay enabled for the photo/audio health scans
  res.headers.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()');
  res.headers.set('X-DNS-Prefetch-Control', 'off');
  return res;
}

export function middleware(req) {
  const { pathname } = req.nextUrl;
  const hasSession = Boolean(req.cookies.get('taulcam_session')?.value);

  // Logged-in users don't need the auth screens
  if (hasSession && AUTH_PAGES.includes(pathname)) {
    return withSecurityHeaders(NextResponse.redirect(new URL('/', req.url)));
  }

  // Anonymous users bounce from app pages to login (keep ?next for the return trip)
  if (!hasSession && isProtected(pathname)) {
    const login = new URL('/login', req.url);
    login.searchParams.set('next', pathname);
    return withSecurityHeaders(NextResponse.redirect(login));
  }

  return withSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!api/|_next/|icon.svg|favicon.ico|test-flock-photo.jpg).*)'],
};
