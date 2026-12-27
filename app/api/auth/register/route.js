import { db } from '@/lib/db';
import { hashPassword, createSession, sessionCookie } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(req) {
  // Abuse guard: sign-ups are open during beta, but one IP cannot mint farms endlessly.
  const rl = rateLimit(`register:${clientIp(req)}`, LIMITS.register.limit, LIMITS.register.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'Too many registrations from this network. Please try again later.');

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const { farmName, name, email, password, phone, city } = body;
  if (!name?.trim() || !email?.trim() || !password) {
    return Response.json({ error: 'Name, email and password are required' }, { status: 400 });
  }
  if (String(name).trim().length > 80 || String(farmName || '').trim().length > 120) {
    return Response.json({ error: 'Name or farm name is too long' }, { status: 400 });
  }
  const emailNorm = email.trim().toLowerCase();
  if (!EMAIL_RE.test(emailNorm) || emailNorm.length > 160) {
    return Response.json({ error: 'Please enter a valid email address' }, { status: 400 });
  }
  if (String(password).length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return Response.json({ error: 'Password must be at least 8 characters and include letters and numbers' }, { status: 400 });
  }
  const existing = await db.user.findUnique({ where: { email: emailNorm } });
  if (existing) return Response.json({ error: 'An account with this email already exists' }, { status: 409 });

  // Audit DB-07: farm + user in one transaction — a losing duplicate-email race
  // previously left an orphaned ghost Farm in the admin console.
  const { farm, user: newUser } = await db.$transaction(async (tx) => {
    const f = await tx.farm.create({
      data: {
        name: farmName?.trim() || `${name.trim()}'s Farm`,
        ownerName: name.trim(),
        phone: phone?.trim() || null,
        city: city?.trim() || null,
        plan: 'FREE',
      },
    });
    const u = await tx.user.create({
      data: {
        farmId: f.id,
        name: name.trim(),
        email: emailNorm,
        passwordHash: hashPassword(password),
        role: 'FARM_ADMIN',
        phone: phone?.trim() || null,
      },
    });
    return { farm: f, user: u };
  });
  const user = newUser;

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
