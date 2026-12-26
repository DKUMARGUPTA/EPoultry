import { db } from '@/lib/db';
import { verifyPassword, createSession, sessionCookie } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const body = await req.json().catch(() => null);
  if (!body?.email || !body?.password) {
    return Response.json({ error: 'Email and password are required' }, { status: 400 });
  }
  const email = String(body.email).trim().toLowerCase();

  // Brute-force guard: per IP+email pair, plus a wider per-IP net.
  const ip = clientIp(req);
  const rl = rateLimit(`login:${ip}:${email}`, LIMITS.login.limit, LIMITS.login.windowMs);
  const rlIp = rateLimit(`login-ip:${ip}`, LIMITS.login.limit * 4, LIMITS.login.windowMs);
  if (!rl.allowed || !rlIp.allowed) {
    return tooManyRequests(rl.allowed ? rlIp : rl, 'Too many login attempts. Please wait a few minutes and try again.');
  }

  const user = await db.user.findUnique({
    where: { email },
    include: { farm: true },
  });
  if (!user || !user.active || !verifyPassword(body.password, user.passwordHash)) {
    return Response.json({ error: 'Invalid email or password' }, { status: 401 });
  }

  // Housekeeping: drop this user's expired sessions (keeps the table lean).
  await db.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } }).catch(() => {});

  const token = await createSession(user.id);
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'auth.login' });
  return Response.json(
    {
      user: { id: user.id, name: user.name, email: user.email, role: user.role, farmId: user.farmId },
      farm: user.farm ? { id: user.farm.id, name: user.farm.name, plan: user.farm.plan } : null,
    },
    { headers: { 'Set-Cookie': sessionCookie(token) } }
  );
}
