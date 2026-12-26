import { db } from '@/lib/db';
import { requireUser, scopeWhere } from '@/lib/auth';
import { checkCreateLimit } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { user, res } = await requireUser(req);
  if (res) return res;
  const sheds = await db.shed.findMany({
    where: scopeWhere(user),
    orderBy: { id: 'asc' },
    include: { flocks: { where: { status: 'ACTIVE' } } },
  });
  return Response.json(sheds);
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;

  const body = await req.json();
  if (!body.name?.trim()) return Response.json({ error: 'Shed name is required' }, { status: 400 });
  const limitRes = await checkCreateLimit(user, 'shed');
  if (limitRes) return limitRes;
  const shed = await db.shed.create({
    data: {
      farmId: user.farmId ?? null,
      name: body.name.trim(),
      capacity: parseInt(body.capacity) || 5000,
      notes: body.notes?.trim() || null,
      areaM2: body.areaM2 ? parseFloat(body.areaM2) : null,
    },
  });
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'shed.create', detail: `${shed.name} · capacity ${shed.capacity}` });
  return Response.json(shed, { status: 201 });
}
