import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function DELETE(req, { params }) {
  const { res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  const { id } = await params;
  await db.eggRecord.delete({ where: { id: parseInt(id) } });
  return Response.json({ ok: true });
}
