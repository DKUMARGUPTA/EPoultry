import { db } from '@/lib/db';
import { getSessionUser, verifyPassword, hashPassword, validatePassword, SESSION_COOKIE } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

function currentSessionToken(req) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

/**
 * Self-service password change for a logged-in user (Settings → Security).
 * Requires the CURRENT password — unlike admin-issued reset links, a hijacked
 * tab cannot rotate the password without knowing the existing one.
 * The current session survives (the user stays logged in); all other sessions
 * are dropped so stale devices re-authenticate.
 */
export async function POST(req) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: 'Please log in to continue' }, { status: 401 });

  const rl = rateLimit(`chpw:${user.id}`, LIMITS.password.limit, LIMITS.password.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'Too many attempts. Please wait a few minutes and try again.');

  const body = await req.json().catch(() => null);
  if (!body?.currentPassword || !body?.newPassword) {
    return Response.json({ error: 'Current and new password are required' }, { status: 400 });
  }
  if (!validatePassword(body.newPassword)) {
    return Response.json({ error: 'New password must be at least 8 characters and include letters and numbers' }, { status: 400 });
  }

  const row = await db.user.findUnique({ where: { id: user.id } });
  if (!row || !verifyPassword(body.currentPassword, row.passwordHash)) {
    return Response.json({ error: 'Current password is incorrect' }, { status: 400 });
  }
  if (verifyPassword(body.newPassword, row.passwordHash)) {
    return Response.json({ error: 'New password must be different from the current one' }, { status: 400 });
  }

  await db.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(body.newPassword) } });

  const keep = currentSessionToken(req);
  await db.session.deleteMany({ where: { userId: user.id, id: { not: keep } } }).catch(() => {});

  await logActivity({
    farmId: user.farmId,
    farmName: user.farm?.name,
    userId: user.id,
    actor: user.name,
    action: 'auth.password_reset',
    detail: 'password changed from Settings',
  });

  return Response.json({ ok: true, message: 'Password updated. Other devices have been signed out.' });
}
