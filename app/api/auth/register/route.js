import { db } from '@/lib/db';
import { hashPassword, createSession, sessionCookie } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const { farmName, name, email, password, phone, city } = body;
  if (!name?.trim() || !email?.trim() || !password) {
    return Response.json({ error: 'Name, email and password are required' }, { status: 400 });
  }
  if (String(password).length < 6) {
    return Response.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
  }
  const emailNorm = email.trim().toLowerCase();
  const existing = await db.user.findUnique({ where: { email: emailNorm } });
  if (existing) return Response.json({ error: 'An account with this email already exists' }, { status: 409 });

  const farm = await db.farm.create({
    data: {
      name: farmName?.trim() || `${name.trim()}'s Farm`,
      ownerName: name.trim(),
      phone: phone?.trim() || null,
      city: city?.trim() || null,
      plan: 'FREE',
    },
  });

  const user = await db.user.create({
    data: {
      farmId: farm.id,
      name: name.trim(),
      email: emailNorm,
      passwordHash: hashPassword(password),
      role: 'FARM_ADMIN',
      phone: phone?.trim() || null,
    },
  });

  const token = await createSession(user.id);
  await logActivity({ farmId: farm.id, farmName: farm.name, userId: user.id, actor: user.name, action: 'auth.register', detail: farm.name });
  return Response.json(
    {
      user: { id: user.id, name: user.name, email: user.email, role: user.role, farmId: farm.id },
      farm: { id: farm.id, name: farm.name, plan: farm.plan },
    },
    { status: 201, headers: { 'Set-Cookie': sessionCookie(token) } }
  );
}
