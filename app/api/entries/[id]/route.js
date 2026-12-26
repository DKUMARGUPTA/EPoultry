import { db } from '@/lib/db';
import { requireUser, canAccessFarm, notFoundRes } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const entry = await db.dailyEntry.findUnique({
    where: { id: parseInt(id) },
    include: { flock: true },
  });
  if (!entry) return notFoundRes('Entry');
  if (!canAccessFarm(user, entry.flock.farmId)) return notFoundRes('Entry');
  await db.dailyEntry.delete({ where: { id: entry.id } });
  await logActivity({
    farmId: entry.flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'entry.delete', detail: `${entry.flock.code} day ${entry.dayNumber} entry removed`,
  });
  return Response.json({ ok: true });
}
