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
  // Phase B: generated stock moves are immutable physical facts (the feed was
  // still consumed) — deleting the entry does NOT delete them. If the entry was
  // wrong, the correction is an ADJUST/WASTE in Inventory, never a silent edit.
  const stockMoveCount = await db.stockMove.count({
    where: { farmId: entry.flock.farmId, sourceKey: `daily-entry:${entry.flockId}:d${entry.dayNumber}` },
  });
  await db.dailyEntry.delete({ where: { id: entry.id } });
  await logActivity({
    farmId: entry.flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'entry.delete',
    detail: `${entry.flock.code} day ${entry.dayNumber} entry removed${stockMoveCount > 0 ? ` · ${stockMoveCount} stock move(s) kept — adjust inventory if the feed amount was wrong` : ''}`,
  });
  return Response.json({ ok: true, stockNote: stockMoveCount > 0 ? `${stockMoveCount} inventory move(s) for this day stay recorded — adjust stock if the feed amount was wrong` : null });
}
