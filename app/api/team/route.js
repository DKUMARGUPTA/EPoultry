import { db } from '@/lib/db';
import { hashPassword, requireUser, validatePassword } from '@/lib/auth';
import { planOf } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** Team management for the logged-in farm (FARM_ADMIN+). Super admins see all users. */
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const where = user.role === 'SUPER_ADMIN' ? {} : { farmId: user.farmId };
  const users = await db.user.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, email: true, role: true, phone: true, active: true, createdAt: true, farmId: true, farm: { select: { name: true } } },
  });
  return Response.json(users);
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Super admins manage users from the Admin Console' }, { status: 400 });

  const farm = await db.farm.findUnique({ where: { id: user.farmId } });
  const plan = planOf(farm?.plan);
  const count = await db.user.count({ where: { farmId: user.farmId } });
  if (count >= plan.features.teamMembers) {
    return Response.json({ error: `${plan.name} plan allows ${plan.features.teamMembers} team member(s) — upgrade to add more.`, upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json();
  if (!body.name?.trim() || !body.email?.trim() || !body.password) {
    return Response.json({ error: 'Name, email and password are required' }, { status: 400 });
  }
  // Audit SEC-10: team members get the same register-grade password policy.
  if (!validatePassword(body.password)) {
    return Response.json({ error: 'Password must be at least 8 characters and include letters and numbers' }, { status: 400 });
  }
  const emailNorm = body.email.trim().toLowerCase();
  const existing = await db.user.findUnique({ where: { email: emailNorm } });
  if (existing) return Response.json({ error: 'This email is already registered' }, { status: 409 });

  const member = await db.user.create({
    data: {
      farmId: user.farmId,
      name: body.name.trim(),
      email: emailNorm,
      passwordHash: hashPassword(body.password),
      role: body.role === 'FARM_ADMIN' ? 'FARM_ADMIN' : 'FARMER',
      phone: body.phone?.trim() || null,
    },
  });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'team.add', detail: `${member.name} (${member.role})` });
  return Response.json({ ok: true, member: { id: member.id, name: member.name, role: member.role } }, { status: 201 });
}

export async function PATCH(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const body = await req.json();
  const id = parseInt(body.id);
  const target = await db.user.findUnique({ where: { id } });
  if (!target) return Response.json({ error: 'User not found' }, { status: 404 });
  if (user.role !== 'SUPER_ADMIN' && target.farmId !== user.farmId) {
    return Response.json({ error: 'You can only manage users of your own farm' }, { status: 403 });
  }
  if (target.id === user.id && body.active === false) {
    return Response.json({ error: 'You cannot deactivate your own account' }, { status: 400 });
  }
  const data = {};
  if (body.active !== undefined) data.active = !!body.active;
  // Audit SEC-10: whitelist role values — a garbage string would corrupt ROLE_RANK lookups.
  if (body.role && user.role === 'SUPER_ADMIN' && ['SUPER_ADMIN', 'FARM_ADMIN', 'FARMER'].includes(body.role)) data.role = body.role;
  const updated = await db.user.update({ where: { id }, data });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'team.update', detail: `${updated.name} -> ${JSON.stringify(data)}` });
  return Response.json({ ok: true, user: { id: updated.id, active: updated.active, role: updated.role } });
}

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const id = parseInt(new URL(req.url).searchParams.get('id')) || null; // audit F-13: proper query parsing (split('id=') broke on multi-param URLs)
  if (!id) return Response.json({ error: 'id query param required' }, { status: 400 });
  const target = await db.user.findUnique({ where: { id } });
  if (!target) return Response.json({ error: 'User not found' }, { status: 404 });
  if (user.role !== 'SUPER_ADMIN' && target.farmId !== user.farmId) {
    return Response.json({ error: 'You can only manage users of your own farm' }, { status: 403 });
  }
  if (target.id === user.id) return Response.json({ error: 'You cannot remove your own account' }, { status: 400 });
  await db.user.delete({ where: { id } });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'team.remove', detail: target.name });
  return Response.json({ ok: true });
}
