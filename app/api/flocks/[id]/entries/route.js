import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function POST(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const flockId = parseInt(id);
  const flock = await db.flock.findUnique({ where: { id: flockId } });
  if (!flock) return Response.json({ error: 'Flock not found' }, { status: 404 });

  const body = await req.json();
  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid date' }, { status: 400 });

  const dayNumber =
    body.dayNumber != null
      ? parseInt(body.dayNumber)
      : Math.max(1, Math.floor((date.setHours(0, 0, 0, 0) - new Date(flock.startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);

  const entry = await db.dailyEntry.create({
    data: {
      flockId,
      date,
      dayNumber,
      mortality: parseInt(body.mortality) || 0,
      feedKg: parseFloat(body.feedKg) || 0,
      waterL: body.waterL != null && body.waterL !== '' ? parseFloat(body.waterL) : null,
      avgWeight: body.avgWeight != null && body.avgWeight !== '' ? parseFloat(body.avgWeight) : null,
      minWeight: body.minWeight != null && body.minWeight !== '' ? parseFloat(body.minWeight) : null,
      maxWeight: body.maxWeight != null && body.maxWeight !== '' ? parseFloat(body.maxWeight) : null,
      tempC: body.tempC != null && body.tempC !== '' ? parseFloat(body.tempC) : null,
      notes: body.notes?.trim() || null,
    },
  });
  await logActivity({ farmId: flock.farmId, userId: user.id, actor: user.name, action: 'entry.add', detail: `${flock.code} day ${entry.dayNumber} · mortality ${entry.mortality} · feed ${entry.feedKg} kg` });
  return Response.json(entry, { status: 201 });
}
