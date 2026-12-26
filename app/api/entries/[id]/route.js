import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function DELETE(req, { params }) {
  const { id } = await params;
  await db.dailyEntry.delete({ where: { id: parseInt(id) } });
  return Response.json({ ok: true });
}
