import { db } from '@/lib/db';
import { VACCINE_PROGRAMS } from '@/lib/vaccine';
import { buildPhasesFromPreset } from '@/lib/feed';
import { requireUser, scopeWhere } from '@/lib/auth';
import { checkCreateLimit } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { user, res } = await requireUser(req);
  if (res) return res;
  const flocks = await db.flock.findMany({
    where: scopeWhere(user),
    orderBy: { createdAt: 'desc' },
    include: { shed: true, feedPhases: { orderBy: { startDay: 'asc' } }, vaccines: { orderBy: { dayNumber: 'asc' } } },
  });
  return Response.json(flocks);
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;

  const body = await req.json();
  if (!body.breed || !body.startDate || !body.chickCount) {
    return Response.json({ error: 'Breed, start date and chick count are required' }, { status: 400 });
  }
  const limitRes = await checkCreateLimit(user, 'flock');
  if (limitRes) return limitRes;
  const start = new Date(body.startDate);
  if (isNaN(start.getTime())) return Response.json({ error: 'Invalid start date' }, { status: 400 });

  const count = await db.flock.count();
  const code = `FLC-${new Date().getFullYear()}-${String(count + 1).padStart(3, '0')}`;

  // Farmer-practice options (every farm runs batches differently)
  const vaccinationMode = ['TEMPLATE', 'CUSTOM', 'NONE'].includes(body.vaccinationMode) ? body.vaccinationMode : 'TEMPLATE';
  const vaccineProgram = VACCINE_PROGRAMS[body.vaccineProgram] ? body.vaccineProgram : 'standard';
  const presetId = typeof body.feedPreset === 'string' && body.feedPreset ? body.feedPreset : 'standard-10ps';
  const phases = buildPhasesFromPreset(presetId);

  const vaccineCreate = vaccinationMode === 'NONE'
    ? undefined
    : vaccinationMode === 'CUSTOM'
      ? undefined // custom programs are built per-flock after creation
      : {
          create: vaccineProgram === 'minimal'
            ? VACCINE_PROGRAMS.minimal.items.map((v) => ({
                dayNumber: v.dayNumber, vaccine: v.vaccine, method: v.method, dose: v.dose,
                dueDate: new Date(start.getTime() + (v.dayNumber - 1) * 86400000), notes: v.note || null,
              }))
            : VACCINE_PROGRAMS.standard.items.map((v) => ({
                dayNumber: v.dayNumber, vaccine: v.vaccine, method: v.method, dose: v.dose,
                dueDate: new Date(start.getTime() + (v.dayNumber - 1) * 86400000), notes: v.note || null,
              })),
        };

  const flock = await db.flock.create({
    data: {
      code,
      farmId: user.farmId ?? null,
      breed: body.breed,
      shedId: body.shedId ? parseInt(body.shedId) : null,
      startDate: start,
      chickCount: parseInt(body.chickCount),
      chickCost: parseFloat(body.chickCost) || 0,
      notes: body.notes?.trim() || null,
      vaccinationMode,
      vaccines: vaccineCreate,
      feedPhases: {
        create: phases.map((ph) => ({ feedType: ph.feedType, name: ph.name || null, startDay: ph.startDay, endDay: ph.endDay, note: ph.note || null })),
      },
    },
    include: { shed: true, vaccines: true, feedPhases: true },
  });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'flock.create', detail: `${flock.code} · ${flock.breed} · ${flock.chickCount} chicks` });
  return Response.json(flock, { status: 201 });
}
