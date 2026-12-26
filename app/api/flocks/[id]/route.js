import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function GET(req, { params }) {
  const { id } = await params;
  const flock = await db.flock.findUnique({
    where: { id: parseInt(id) },
    include: {
      shed: true,
      entries: { orderBy: { dayNumber: 'asc' } },
      analyses: { orderBy: { createdAt: 'desc' }, take: 20 },
      vaccines: { orderBy: { dayNumber: 'asc' } },
      feedPhases: { orderBy: { startDay: 'asc' } },
    },
  });
  if (!flock) return Response.json({ error: 'Flock not found' }, { status: 404 });
  return Response.json(flock);
}

export async function PATCH(req, { params }) {
  const { id } = await params;
  const body = await req.json();
  const flock = await db.flock.update({
    where: { id: parseInt(id) },
    data: {
      ...(body.status ? { status: body.status } : {}),
      ...(body.shedId !== undefined ? { shedId: body.shedId ? parseInt(body.shedId) : null } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
      ...(body.chickCost != null ? { chickCost: parseFloat(body.chickCost) } : {}),
      ...(body.vaccinationMode && ['TEMPLATE', 'CUSTOM', 'NONE'].includes(body.vaccinationMode) ? { vaccinationMode: body.vaccinationMode } : {}),
    },
  });
  return Response.json(flock);
}

export async function DELETE(req, { params }) {
  const { id } = await params;
  await db.flock.delete({ where: { id: parseInt(id) } });
  return Response.json({ ok: true });
}
