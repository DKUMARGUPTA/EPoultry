import { db } from '@/lib/db';
import { requireUser, createPasswordReset, canAccessFarm } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Issue a one-time password reset link for a team member (FARM_ADMIN+).
 * No email infra in the stack yet — the link is shown once and meant to be
 * shared in person / over WhatsApp, then consumed on the public /reset page.
 * Farm admins may reset members of their own farm; super admins may reset
 * anyone, including their own account (platform-operator lockout escape hatch).
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  // Password ops are rate-limited per user — a compromised admin session cannot
  // spray reset links for the whole directory in a burst.
  const rl = rateLimit(`team-pwreset:${user.id}`, LIMITS.password.limit, LIMITS.password.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'Too many reset requests. Please wait a few minutes and try again.');

  const body = await req.json().catch(() => null);
  const id = parseInt(body?.id, 10);
  if (!id || Number.isNaN(id)) return Response.json({ error: 'User id is required' }, { status: 400 });

  const target = await db.user.findUnique({ where: { id } });
  if (!target) return Response.json({ error: 'User not found' }, { status: 404 });

  const self = target.id === user.id;
  if (user.role !== 'SUPER_ADMIN') {
    if (self) return Response.json({ error: 'Use Settings → Change password to update your own password' }, { status: 400 });
    if (!canAccessFarm(user, target.farmId)) {
      return Response.json({ error: 'You can only reset passwords for users of your own farm' }, { status: 403 });
    }
    if (target.role === 'SUPER_ADMIN') {
      return Response.json({ error: 'Only a super admin can reset another super admin' }, { status: 403 });
    }
  }

  const raw = await createPasswordReset(target.id);
  await logActivity({
    farmId: target.farmId ?? user.farmId,
    farmName: target.farmId === user.farmId ? user.farm?.name : undefined,
    userId: user.id,
    actor: user.name,
    action: 'team.password_reset',
    detail: `reset link issued for ${target.email}`,
  });

  return Response.json({
    ok: true,
    resetUrl: `/reset?token=${raw}`,
    expiresInMin: 30,
    target: { name: target.name, email: target.email },
    note: 'Shown once — copy it now. The link expires in 30 minutes and works one time only.',
  });
}
