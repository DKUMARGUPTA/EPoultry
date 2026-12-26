import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function PATCH(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const body = await req.json();
  const status = body.status;
  if (!['PENDING', 'DONE', 'SKIPPED'].includes(status)) {
    return Response.json({ error: 'Invalid status' }, { status: 400 });
  }
  const task = await db.vaccineTask.update({
    where: { id: parseInt(id) },
    data: { status, doneAt: status === 'DONE' ? new Date() : null, ...(body.notes !== undefined ? { notes: body.notes } : {}) },
  });
  await logActivity({ farmId: user.farmId, userId: user.id, actor: user.name, action: 'vaccine.status', detail: `${task.vaccine} -> ${status}` });
  return Response.json(task);
}
