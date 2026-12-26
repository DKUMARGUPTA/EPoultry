import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { PLANS } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** Self-serve plan switch (demo billing) — FARM_ADMIN can change their own farm's plan. */
export async function PATCH(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Super admins change plans from the Admin Console' }, { status: 400 });

  const body = await req.json();
  if (!body.plan || !PLANS[body.plan]) return Response.json({ error: 'Unknown plan' }, { status: 400 });
  const farm = await db.farm.update({ where: { id: user.farmId }, data: { plan: body.plan } });
  await logActivity({ farmId: user.farmId, farmName: farm.name, userId: user.id, actor: user.name, action: 'plan.change', detail: `-> ${body.plan}` });
  return Response.json({ ok: true, farm: { id: farm.id, name: farm.name, plan: farm.plan } });
}
