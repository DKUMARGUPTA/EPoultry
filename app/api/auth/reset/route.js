import { db } from '@/lib/db';
import { verifyPassword, hashPassword, validatePassword, consumePasswordReset } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Consume a one-time reset token and set a new password (public endpoint).
 * Responses are deliberately generic — a caller can never probe whether an
 * email exists or whether a specific token is "close" to valid.
 */
export async function POST(req) {
  // Public brute-face guard: per-IP, same budget as other password ops.
  const ip = clientIp(req);
  const rl = rateLimit(`auth-reset:${ip}`, LIMITS.password.limit, LIMITS.password.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'Too many attempts. Please wait a few minutes and try again.');

  const body = await req.json().catch(() => null);
  if (!body?.token || !body?.password) {
    return Response.json({ error: 'Reset link and new password are required' }, { status: 400 });
  }
  if (!validatePassword(body.password)) {
    return Response.json({ error: 'Password must be at least 8 characters and include letters and numbers' }, { status: 400 });
  }

  const userId = await consumePasswordReset(String(body.token));
  if (!userId) {
    return Response.json({ error: 'Invalid or expired reset link. Ask your farm admin for a fresh one.' }, { status: 400 });
  }

  const user = await db.user.update({
    where: { id: userId },
    data: { passwordHash: hashPassword(body.password) },
  });

  // The old password is dead: kill every existing session, including any the
  // attacker (or a forgotten device) may still hold.
  await db.session.deleteMany({ where: { userId } }).catch(() => {});

  await logActivity({
    farmId: user.farmId,
    userId,
    actor: user.name,
    action: 'auth.password_reset',
    detail: 'password changed via reset link',
  });

  return Response.json({ ok: true, message: 'Password updated — you can sign in with the new password now.' });
}
