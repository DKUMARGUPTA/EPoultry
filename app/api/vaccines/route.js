import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** Add a single vaccine task to a flock's custom program. */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const body = await req.json();
  const flockId = parseInt(body.flockId);
  const dayNumber = parseInt(body.dayNumber);
  if (!flockId || !dayNumber || dayNumber < 1 || dayNumber > 90) {
    return Response.json({ error: 'Flock and a day number (1–90) are required' }, { status: 400 });
  }
  if (!body.vaccine?.trim()) return Response.json({ error: 'Vaccine name is required' }, { status: 400 });

  const flock = await db.flock.findUnique({ where: { id: flockId } });
  if (!flock) return Response.json({ error: 'Flock not found' }, { status: 404 });

  const task = await db.vaccineTask.create({
    data: {
      flockId,
      dayNumber,
      vaccine: body.vaccine.trim().slice(0, 120),
      method: body.method?.trim() || 'Drinking water',
      dose: body.dose?.trim().slice(0, 120) || null,
      notes: body.notes?.trim().slice(0, 240) || null,
      dueDate: new Date(new Date(flock.startDate).getTime() + (dayNumber - 1) * 86400000),
    },
  });
  if (flock.vaccinationMode === 'TEMPLATE' || flock.vaccinationMode === 'NONE') {
    await db.flock.update({ where: { id: flockId }, data: { vaccinationMode: 'CUSTOM' } });
  }
  await logActivity({ farmId: user.farmId, userId: user.id, actor: user.name, action: 'vaccine.add', detail: `${flock.code} · day ${dayNumber} ${task.vaccine}` });
  return Response.json(task, { status: 201 });
}
