import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { logActivity } from '@/lib/log';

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

  const dayNumber =
    body.dayNumber != null
      ? parseInt(body.dayNumber)
      : Math.max(1, Math.floor((date.setHours(0, 0, 0, 0) - new Date(flock.startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);
  if (!dayNumber || dayNumber < 1 || dayNumber > 200) {
    return Response.json({ error: 'Day number must be between 1 and 200' }, { status: 400 });
  }
  const mortality = parseInt(body.mortality) || 0;
  if (mortality < 0 || mortality > flock.chickCount) {
    return Response.json({ error: `Mortality must be between 0 and ${flock.chickCount}` }, { status: 400 });
  }
  const feedKg = parseFloat(body.feedKg) || 0;
  if (feedKg < 0 || feedKg > 10000) {
    return Response.json({ error: 'Feed must be between 0 and 10,000 kg' }, { status: 400 });
  }

  const entry = await db.dailyEntry.create({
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
  });
  await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'entry.add', detail: `${flock.code} day ${entry.dayNumber} · mortality ${entry.mortality} · feed ${entry.feedKg} kg` });
  return Response.json(entry, { status: 201 });
}
