import { db } from '@/lib/db';
import crypto from 'crypto';
import { VACCINE_PROGRAMS } from '@/lib/vaccine';
import { buildPhasesFromPreset } from '@/lib/feed';
import { requireUser, requireShed, scopeWhere } from '@/lib/auth';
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
  // Audit F-10: numeric + enum validation — "abc" used to become NaN (unhandled
  // Prisma 500) and negatives created impossible flocks.
  const chickCount = parseInt(body.chickCount, 10);
  if (!Number.isInteger(chickCount) || chickCount < 1 || chickCount > 500000) {
    return Response.json({ error: 'Chick count must be a whole number between 1 and 500,000' }, { status: 400 });
  }
  if (!['Cobb430Y', 'Ross308'].includes(body.breed)) {
    return Response.json({ error: 'Breed must be Cobb430Y or Ross308' }, { status: 400 });
  }
  const limitRes = await checkCreateLimit(user, 'flock');
  if (limitRes) return limitRes;
  const start = new Date(body.startDate);
  if (isNaN(start.getTime())) return Response.json({ error: 'Invalid start date' }, { status: 400 });

  // Audit C3 fix: a supplied shedId must belong to the caller's farm.
  let shedId = null;
  if (body.shedId) {
    const { shed, res: shedRes } = await requireShed(user, body.shedId);
    if (shedRes) return shedRes;
    shedId = shed.id;
  }

  // Audit H4 fix: count()+1 collides after deletions / concurrent creates.
  // Collision-proof code: FLC-<year>-<5 unambiguous random chars>, with a
  // unique-constraint retry as belt and braces.
  const year = new Date().getFullYear();
  const randSuffix = () => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/1/O/0
    let s = '';
    const bytes = crypto.randomBytes(5);
    for (let i = 0; i < 5; i++) s += alphabet[bytes[i] % alphabet.length];
    return s;
  };
  const makeCode = () => `FLC-${year}-${randSuffix()}`;
  let code = makeCode();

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

  let flock;
  for (let attempt = 0; ; attempt++) {
    try {
      flock = await db.flock.create({
        data: {
          code,
          farmId: user.farmId ?? null,
          breed: body.breed,
          shedId,
          startDate: start,
          chickCount,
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
      break;
    } catch (e) {
      if (e?.code === 'P2002' && attempt < 3) { code = makeCode(); continue; } // rare suffix collision — retry
      throw e;
    }
  }
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'flock.create', detail: `${flock.code} · ${flock.breed} · ${flock.chickCount} chicks` });
  return Response.json(flock, { status: 201 });
}
