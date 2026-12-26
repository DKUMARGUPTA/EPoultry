import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function PATCH(req, { params }) {
  const { id } = await params;
  const body = await req.json();
  const shed = await db.shed.update({
    where: { id: parseInt(id) },
    data: {
      ...(body.name ? { name: body.name.trim() } : {}),
      ...(body.capacity != null ? { capacity: parseInt(body.capacity) || 5000 } : {}),
      ...(body.notes != null ? { notes: body.notes } : {}),
    },
  });
  return Response.json(shed);
}

export async function DELETE(req, { params }) {
  const { id } = await params;
  const active = await db.flock.findFirst({ where: { shedId: parseInt(id), status: 'ACTIVE' } });
  if (active) return Response.json({ error: 'Shed has an active flock. Reassign it first.' }, { status: 400 });
  await db.shed.delete({ where: { id: parseInt(id) } });
  return Response.json({ ok: true });
}
