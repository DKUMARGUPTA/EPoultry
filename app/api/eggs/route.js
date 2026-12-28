import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { logActivity } from '@/lib/log';
import { generateMovesForEggRecord } from '@/lib/inventory/generate';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const where = user.farmId ? { farmId: user.farmId } : {};
  const records = await db.eggRecord.findMany({ where, orderBy: { date: 'desc' }, take: 120 });
  return Response.json(records);
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — egg records belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'eggModule')) {
    return Response.json({ error: 'The Egg Production module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json();
  if (!body.date || !body.collected) return Response.json({ error: 'Date and collected count are required' }, { status: 400 });
  const date = new Date(body.date);
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid date' }, { status: 400 });

  let record;
  try {
    record = await db.eggRecord.create({
      data: {
        farmId: user.farmId,
        date,
        collected: parseInt(body.collected) || 0,
        broken: parseInt(body.broken) || 0,
        small: parseInt(body.small) || 0,
        medium: parseInt(body.medium) || 0,
        large: parseInt(body.large) || 0,
        xl: parseInt(body.xl) || 0,
        notes: body.notes?.trim() || null,
      },
    });
  } catch (e) {
    if (e?.code === 'P2002') {
      return Response.json({ error: "An egg record for this date already exists — edit it instead" }, { status: 409 }); // audit DB-11
    }
    throw e;
  }
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'egg.add', detail: `${record.collected} eggs collected` });

  // Phase B: the collection becomes an EGG IN lot (nil cost) + a WASTE move for
  // broken eggs — idempotent per record, subledger-only (no GL posting for nil
  // cost). A ledger problem must never block collection: surface, don't fail.
  let stock = null;
  try {
    const gen = await generateMovesForEggRecord(db, { farmId: user.farmId, record, userId: user.id, actor: user.name });
    stock = { generated: gen.generated, reason: gen.reason, lotId: gen.lotId };
  } catch (e) {
    await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'erp.stock.gap', detail: `egg stock generator failed for record #${record.id}: ${e.message}` });
    stock = { error: 'inventory update failed — record saved; check Activity log' };
  }
  return Response.json({ ...record, stock }, { status: 201 });
}
