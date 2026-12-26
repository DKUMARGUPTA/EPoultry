import { db } from '@/lib/db';
import { verifyPassword, createSession, sessionCookie } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const body = await req.json().catch(() => null);
  if (!body?.email || !body?.password) {
    return Response.json({ error: 'Email and password are required' }, { status: 400 });
  }
  const user = await db.user.findUnique({
    where: { email: String(body.email).trim().toLowerCase() },
    include: { farm: true },
  });
  if (!user || !user.active || !verifyPassword(body.password, user.passwordHash)) {
    return Response.json({ error: 'Invalid email or password' }, { status: 401 });
  }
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
