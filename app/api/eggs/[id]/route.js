import { db } from '@/lib/db';
import { requireUser, requireEgg } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const { id } = await params;
  const { egg, res: eggRes } = await requireEgg(user, id);
  if (eggRes) return eggRes;
  // Phase B: the generated egg lot/moves are immutable facts — deleting the
  // record keeps them; corrections happen as ADJUST/WASTE moves in Inventory.
  const stockMoveCount = await db.stockMove.count({
    where: { farmId: egg.farmId, sourceType: 'EGG_RECORD', sourceId: egg.id },
  });
  await db.eggRecord.delete({ where: { id: egg.id } });
  await logActivity({
    farmId: egg.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'egg.delete',
    detail: `Egg record ${new Date(egg.date).toISOString().slice(0, 10)} deleted${stockMoveCount > 0 ? ` · ${stockMoveCount} stock move(s) kept — adjust inventory if needed` : ''}`,
  });
  return Response.json({ ok: true, stockNote: stockMoveCount > 0 ? `${stockMoveCount} inventory move(s) stay recorded — adjust stock in Inventory if needed` : null });
}
