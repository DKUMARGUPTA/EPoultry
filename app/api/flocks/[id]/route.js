import { db } from '@/lib/db';
import { requireUser, requireFlock, requireShed } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(req, { params }) {
  const { user, res } = await requireUser(req);
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id, {
    shed: true,
    entries: { orderBy: { dayNumber: 'asc' } },
    analyses: { orderBy: { createdAt: 'desc' }, take: 20 },
    vaccines: { orderBy: { dayNumber: 'asc' } },
    feedPhases: { orderBy: { startDay: 'asc' } },
  });
  if (flockRes) return flockRes;
  return Response.json(flock);
}

export async function PATCH(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  if (body.chickCost != null && (Number.isNaN(parseFloat(body.chickCost)) || parseFloat(body.chickCost) < 0)) {
    return Response.json({ error: 'Chick cost must be a non-negative number' }, { status: 400 });
  }
  // Audit SEC-02: validate shed ownership on update — mirror the POST guard.
  // Without this, a farmer could attach their flock to another farm's shed
  // (IDOR write) and pull that farm's shed metadata into their own views.
  let shedId;
  if (body.shedId !== undefined) {
    if (body.shedId) {
      const { shed, res: shedRes } = await requireShed(user, body.shedId);
      if (shedRes) return shedRes;
      shedId = shed.id;
    } else {
      shedId = null; // explicit detach
    }
  }
  const updated = await db.flock.update({
    where: { id: flock.id },
    data: {
      ...(body.status ? { status: body.status } : {}),
      ...(body.shedId !== undefined ? { shedId } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
      ...(body.chickCost != null ? { chickCost: parseFloat(body.chickCost) } : {}),
      ...(body.vaccinationMode && ['TEMPLATE', 'CUSTOM', 'NONE'].includes(body.vaccinationMode) ? { vaccinationMode: body.vaccinationMode } : {}),
    },
  });
  await logActivity({
    farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'flock.update', detail: `${flock.code} updated`,
  });
  return Response.json(updated);
}

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;
  await db.flock.delete({ where: { id: flock.id } });
  await logActivity({
    farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'flock.delete', detail: `${flock.code} · ${flock.breed} · ${flock.chickCount} chicks`,
  });
  return Response.json({ ok: true });
}
