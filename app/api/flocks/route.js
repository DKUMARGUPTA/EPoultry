import { db } from '@/lib/db';
import { VACCINE_TEMPLATE } from '@/lib/vaccine';
import { requireUser } from '@/lib/auth';
import { checkCreateLimit } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET() {
  const flocks = await db.flock.findMany({
    orderBy: { createdAt: 'desc' },
    include: { shed: true },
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
      vaccines: {
        create: VACCINE_TEMPLATE.map((v) => ({
          dayNumber: v.dayNumber,
          vaccine: v.vaccine,
          method: v.method,
          dose: v.dose,
          dueDate: new Date(start.getTime() + (v.dayNumber - 1) * 86400000),
          notes: v.note || null,
        })),
      },
    },
    include: { shed: true, vaccines: true },
  });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'flock.create', detail: `${flock.code} · ${flock.breed} · ${flock.chickCount} chicks` });
  return Response.json(flock, { status: 201 });
}
