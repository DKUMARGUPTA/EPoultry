import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { PLANS } from '@/lib/plans';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { res } = await requireUser(req, 'SUPER_ADMIN');
  if (res) return res;
  const farms = await db.farm.findMany({
    orderBy: { createdAt: 'desc' },
    include: { _count: { select: { flocks: true, users: true, sheds: true } } },
  });
  return Response.json(farms);
}

/** Change a farm's plan (super admin). */
export async function PATCH(req) {
  const { res } = await requireUser(req, 'SUPER_ADMIN');
  if (res) return res;
  const body = await req.json();
  const id = parseInt(body.id);
  if (!id || !PLANS[body.plan]) return Response.json({ error: 'id and valid plan required' }, { status: 400 });
  const farm = await db.farm.update({ where: { id }, data: { plan: body.plan } });
  return Response.json({ ok: true, farm: { id: farm.id, name: farm.name, plan: farm.plan } });
}
