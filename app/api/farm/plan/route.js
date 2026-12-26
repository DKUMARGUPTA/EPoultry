import { db } from '@/lib/db';
import { requireUser, canAccessFarm } from '@/lib/auth';
import { PLANS } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * Plan changes are PLATFORM-controlled (audit C8 fix): previously any
 * FARM_ADMIN could self-upgrade FREE → PRO/ENTERPRISE. Until a real billing
 * provider (payment webhook) exists, only SUPER_ADMIN may change a plan —
 * from the Admin Console. Farm admins get an explicit 403.
 * Body: { plan, farmId? } — farmId is a super-admin convenience for
 * cross-farm changes; farm users are limited to their own farm.
 */
export async function PATCH(req) {
  const { user, res } = await requireUser(req, 'SUPER_ADMIN');
  if (res) return res;

  const body = await req.json().catch(() => null);
  if (!body?.plan || !PLANS[body.plan]) return Response.json({ error: 'Unknown plan' }, { status: 400 });

  const targetFarmId = body.farmId != null ? parseInt(body.farmId) : user.farmId;
  if (!targetFarmId || Number.isNaN(targetFarmId)) {
    return Response.json({ error: 'farmId is required when the caller has no farm context' }, { status: 400 });
  }
  if (!canAccessFarm(user, targetFarmId)) {
    return Response.json({ error: 'Farm not found' }, { status: 404 });
  }
  const farm = await db.farm.update({ where: { id: targetFarmId }, data: { plan: body.plan } });
  await logActivity({ farmId: farm.id, farmName: farm.name, userId: user.id, actor: user.name, action: 'plan.change', detail: `-> ${body.plan}` });
  return Response.json({ ok: true, farm: { id: farm.id, name: farm.name, plan: farm.plan } });
}
