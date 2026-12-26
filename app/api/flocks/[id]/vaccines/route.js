import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { VACCINE_PROGRAMS } from '@/lib/vaccine';

export const dynamic = 'force-dynamic';

/**
 * Set the vaccination program for a flock.
 * Body: { mode: 'TEMPLATE', program?: 'standard'|'minimal', keepDone?: bool }
 *     | { mode: 'CUSTOM', tasks?: [{dayNumber, vaccine, method, dose?, notes?}] }
 *     | { mode: 'NONE' }   — biosecurity-only (no vaccination)
 */
export async function POST(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;

  const body = await req.json().catch(() => ({}));
  const mode = body.mode || 'TEMPLATE';

  if (mode === 'NONE') {
    await db.vaccineTask.deleteMany({ where: { flockId: flock.id } });
    const updated = await db.flock.update({ where: { id: flock.id }, data: { vaccinationMode: 'NONE' } });
    await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'vaccine.program', detail: `${flock.code} · biosecurity-only (no vaccination)` });
    return Response.json({ mode: updated.vaccinationMode, tasks: [] });
  }

  if (mode === 'CUSTOM') {
    const tasks = Array.isArray(body.tasks) ? body.tasks : [];
    const clean = tasks
      .filter((t) => t.vaccine && t.dayNumber >= 1 && t.dayNumber <= 90)
      .map((t) => ({
        flockId: flock.id,
        dayNumber: parseInt(t.dayNumber),
        vaccine: String(t.vaccine).trim().slice(0, 120),
        method: String(t.method || 'Drinking water').trim(),
        dose: t.dose ? String(t.dose).trim().slice(0, 120) : null,
        notes: t.notes ? String(t.notes).trim().slice(0, 240) : null,
        dueDate: new Date(new Date(flock.startDate).getTime() + (parseInt(t.dayNumber) - 1) * 86400000),
      }));
    if (!clean.length) return Response.json({ error: 'Custom program needs at least one task with a vaccine name and day' }, { status: 400 });
    await db.vaccineTask.deleteMany({ where: { flockId: flock.id } });
    await db.vaccineTask.createMany({ data: clean });
    await db.flock.update({ where: { id: flock.id }, data: { vaccinationMode: 'CUSTOM' } });
    const saved = await db.vaccineTask.findMany({ where: { flockId: flock.id }, orderBy: { dayNumber: 'asc' } });
    await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'vaccine.program', detail: `${flock.code} · custom program (${saved.length} doses)` });
    return Response.json({ mode: 'CUSTOM', tasks: saved });
  }

  // TEMPLATE mode — from a named program (standard | minimal)
  const program = VACCINE_PROGRAMS[body.program] || VACCINE_PROGRAMS.standard;
  const keepDone = !!body.keepDone;
  if (!keepDone) await db.vaccineTask.deleteMany({ where: { flockId: flock.id } });
  const existing = keepDone ? await db.vaccineTask.findMany({ where: { flockId: flock.id, status: 'DONE' } }) : [];
  const doneDays = new Set(existing.map((t) => t.dayNumber));

  await db.vaccineTask.createMany({
    data: program.items
      .filter((v) => !doneDays.has(v.dayNumber))
      .map((v) => ({
        flockId: flock.id,
        dayNumber: v.dayNumber,
        vaccine: v.vaccine,
        method: v.method,
        dose: v.dose,
        dueDate: new Date(new Date(flock.startDate).getTime() + (v.dayNumber - 1) * 86400000),
        notes: v.note || null,
        ...(doneDays.has(v.dayNumber) ? { status: 'DONE', doneAt: new Date() } : {}),
      })),
  });

  await db.flock.update({ where: { id: flock.id }, data: { vaccinationMode: 'TEMPLATE' } });
  const saved = await db.vaccineTask.findMany({ where: { flockId: flock.id }, orderBy: { dayNumber: 'asc' } });
  await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'vaccine.program', detail: `${flock.code} · ${program.label}` });
  return Response.json({ mode: 'TEMPLATE', program: program.id, tasks: saved });
}
