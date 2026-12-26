import { db } from '@/lib/db';
import { requireUser, requireShed } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function PATCH(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const { shed, res: shedRes } = await requireShed(user, id);
  if (shedRes) return shedRes;

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  const updated = await db.shed.update({
    where: { id: shed.id },
    data: {
      ...(body.name ? { name: body.name.trim() } : {}),
      ...(body.capacity != null ? { capacity: parseInt(body.capacity) || 5000 } : {}),
      ...(body.notes != null ? { notes: body.notes } : {}),
      ...(body.areaM2 !== undefined ? { areaM2: body.areaM2 ? parseFloat(body.areaM2) : null } : {}),
    },
  });
  await logActivity({
    farmId: shed.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'shed.update', detail: `${shed.name} updated`,
  });
  return Response.json(updated);
}

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const { id } = await params;
  const { shed, res: shedRes } = await requireShed(user, id);
  if (shedRes) return shedRes;
  const active = await db.flock.findFirst({ where: { shedId: shed.id, status: 'ACTIVE' } });
  if (active) return Response.json({ error: 'Shed has an active flock. Reassign it first.' }, { status: 400 });
  await db.shed.delete({ where: { id: shed.id } });
  await logActivity({
    farmId: shed.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'shed.delete', detail: `${shed.name} deleted`,
  });
  return Response.json({ ok: true });
}
