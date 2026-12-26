import { db } from '@/lib/db';
import { VACCINE_TEMPLATE } from '@/lib/vaccine';

export const dynamic = 'force-dynamic';

/** (Re)generate the standard vaccination schedule for a flock from the template. */
export async function POST(req, { params }) {
  const { id } = await params;
  const flockId = parseInt(id);
  const flock = await db.flock.findUnique({ where: { id: flockId } });
  if (!flock) return Response.json({ error: 'Flock not found' }, { status: 404 });

  const keepDone = req.url.includes('keepDone=true');
  if (!keepDone) await db.vaccineTask.deleteMany({ where: { flockId } });

  const existing = keepDone ? await db.vaccineTask.findMany({ where: { flockId, status: 'DONE' } }) : [];
  const doneDays = new Set(existing.map((t) => t.dayNumber));

  await db.vaccineTask.createMany({
    data: VACCINE_TEMPLATE.filter((v) => !doneDays.has(v.dayNumber)).map((v) => ({
      flockId,
      dayNumber: v.dayNumber,
      vaccine: v.vaccine,
      method: v.method,
      dose: v.dose,
      dueDate: new Date(new Date(flock.startDate).getTime() + (v.dayNumber - 1) * 86400000),
      notes: v.note || null,
      ...(doneDays.has(v.dayNumber) ? { status: 'DONE', doneAt: new Date() } : {}),
    })),
  });

  const vaccines = await db.vaccineTask.findMany({ where: { flockId }, orderBy: { dayNumber: 'asc' } });
  return Response.json(vaccines);
}
