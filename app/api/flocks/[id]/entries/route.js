import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { generateMovesForDailyEntry } from '@/lib/inventory/generate';

export const dynamic = 'force-dynamic';

export async function POST(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid date' }, { status: 400 });

  // Audit F-07: setHours MUTATES the Date it is called on. Compute the day
  // number on a copy (dayRef) so the stored `date` keeps its original time —
  // previously the mutated local-midnight value was persisted and CSV exports
  // printed the previous day on non-UTC servers.
  const dayRef = new Date(date);
  const dayNumber =
    body.dayNumber != null
      ? parseInt(body.dayNumber)
      : Math.max(1, Math.floor((dayRef.setHours(0, 0, 0, 0) - new Date(flock.startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);
  if (!dayNumber || dayNumber < 1 || dayNumber > 200) {
    return Response.json({ error: 'Day number must be between 1 and 200' }, { status: 400 });
  }
  // Audit F-08/DB-02: one entry per flock per day — duplicates double-count
  // feed and mortality in every KPI (FCR, livability, reports).
  const dup = await db.dailyEntry.findFirst({ where: { flockId: flock.id, dayNumber } });
  if (dup) {
    return Response.json({ error: `Day ${dayNumber} already has an entry — edit the existing entry instead` }, { status: 409 });
  }
  const mortality = parseInt(body.mortality) || 0;
  if (mortality < 0 || mortality > flock.chickCount) {
    return Response.json({ error: `Mortality must be between 0 and ${flock.chickCount}` }, { status: 400 });
  }
  // Audit F-08: cumulative mortality must stay within the placed birds.
  const deadSoFar = await db.dailyEntry.aggregate({ where: { flockId: flock.id }, _sum: { mortality: true } });
  const deadTotal = (deadSoFar._sum?.mortality || 0) + mortality;
  if (deadTotal > flock.chickCount) {
    return Response.json({ error: `Total mortality would be ${deadTotal}, but only ${flock.chickCount} chicks were placed` }, { status: 400 });
  }
  const feedKg = parseFloat(body.feedKg) || 0;
  if (feedKg < 0 || feedKg > 10000) {
    return Response.json({ error: 'Feed must be between 0 and 10,000 kg' }, { status: 400 });
  }

  const entry = await db.dailyEntry
    .create({
      data: {
        flockId: flock.id,
        date,
        dayNumber,
        mortality,
        feedKg,
        waterL: body.waterL != null && body.waterL !== '' ? parseFloat(body.waterL) : null,
        avgWeight: body.avgWeight != null && body.avgWeight !== '' ? parseFloat(body.avgWeight) : null,
        minWeight: body.minWeight != null && body.minWeight !== '' ? parseFloat(body.minWeight) : null,
        maxWeight: body.maxWeight != null && body.maxWeight !== '' ? parseFloat(body.maxWeight) : null,
        tempC: body.tempC != null && body.tempC !== '' ? parseFloat(body.tempC) : null,
        notes: body.notes?.trim() || null,
      },
    })
    .catch((e) => {
      if (e?.code === 'P2002') {
        // Schema-level @@unique([flockId, dayNumber]) backstop (race with a concurrent save)
        throw new Error(`Day ${dayNumber} already has an entry`);
      }
      throw e;
    });
  await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'entry.add', detail: `${flock.code} day ${entry.dayNumber} · mortality ${entry.mortality} · feed ${entry.feedKg} kg` });

  // Phase B: feed consumption becomes real FEED OUT moves (FIFO) + a balanced
  // journal posting — but a stock-ledger problem must never block the farm's
  // daily entry (the generator audits its own gaps; unexpected errors surface
  // as `stock` info in the response, entry still 201).
  let stock = null;
  try {
    stock = await generateMovesForDailyEntry(db, { farmId: flock.farmId, entry, flock, userId: user.id, actor: user.name });
  } catch (e) {
    await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'erp.stock.gap', detail: `feed consumption generator failed for entry #${entry.id}: ${e.message}` });
    stock = { error: 'inventory update failed — entry saved; check Activity log' };
  }
  const stockInfo = stock
    ? {
        generated: stock.generated ?? undefined,
        reason: stock.reason,
        movesCount: stock.movesCount,
        shortfall: stock.shortfall != null ? Number(stock.shortfall) : undefined, // base units (grams)
        error: stock.error,
      }
    : null;

  return Response.json({ ...entry, stock: stockInfo }, { status: 201 });
}
