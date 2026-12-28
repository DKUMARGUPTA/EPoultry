import { db } from '@/lib/db';
import { requireUser, canAccessFarm, notFoundRes } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { generateMovesForVaccineTask } from '@/lib/inventory/generate';

export const dynamic = 'force-dynamic';

/** Update a vaccine task: status (done/skip+reason) or edits (day, name, method, dose, notes). */
export async function PATCH(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const body = await req.json();

  const current = await db.vaccineTask.findUnique({ where: { id: parseInt(id) }, include: { flock: true } });
  if (!current) return notFoundRes('Task');
  if (!canAccessFarm(user, current.flock.farmId)) return notFoundRes('Task');

  const data = {};
  if (body.status !== undefined) {
    if (!['PENDING', 'DONE', 'SKIPPED'].includes(body.status)) {
      return Response.json({ error: 'Invalid status' }, { status: 400 });
    }
    data.status = body.status;
    data.doneAt = body.status === 'DONE' ? new Date() : null;
  }
  if (body.skippedReason !== undefined) data.skippedReason = String(body.skippedReason).trim().slice(0, 240) || null;
  if (body.notes !== undefined) data.notes = String(body.notes).trim().slice(0, 240) || null;
  if (body.vaccine !== undefined && body.vaccine.trim()) data.vaccine = body.vaccine.trim().slice(0, 120);
  if (body.method !== undefined && body.method.trim()) data.method = body.method.trim();
  if (body.dose !== undefined) data.dose = body.dose?.trim().slice(0, 120) || null;

  if (body.dayNumber !== undefined) {
    const day = parseInt(body.dayNumber);
    if (!day || day < 1 || day > 90) return Response.json({ error: 'Day must be 1–90' }, { status: 400 });
    data.dayNumber = day;
    data.dueDate = new Date(new Date(current.flock.startDate).getTime() + (day - 1) * 86400000);
  }

  const task = await db.vaccineTask.update({ where: { id: parseInt(id) }, data });
  await logActivity({
    farmId: current.flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'vaccine.status',
    detail: `${current.flock.code} · ${task.vaccine} → ${body.status || 'edited'}`,
  });

  // Phase B: when marking DONE, the caller may record the doses actually used
  // (consumeDoses + itemCode of the vaccine item in Inventory) — FEFO OUT moves
  // + a balanced cost posting follow, idempotent per task. The free-text `dose`
  // field is advisory text ("0.5 ml") — it is NEVER parsed into doses here.
  let stock = null;
  if (body.status === 'DONE') {
    if (body.consumeDoses != null && body.itemCode) {
      try {
        const gen = await generateMovesForVaccineTask(db, {
          farmId: current.flock.farmId, task, flock: current.flock,
          dosesUsed: body.consumeDoses, itemCode: body.itemCode,
          userId: user.id, actor: user.name,
        });
        stock = {
          generated: gen.generated,
          reason: gen.reason,
          movesCount: gen.movesCount,
          shortfall: gen.shortfall != null ? Number(gen.shortfall) : undefined,
          expiredBlocked: gen.expiredBlocked?.length || 0,
        };
      } catch (e) {
        await logActivity({ farmId: current.flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'erp.stock.gap', detail: `vaccine stock generator failed for task #${task.id}: ${e.message}` });
        stock = { error: 'inventory update failed — task saved; check Activity log' };
      }
    } else {
      stock = { note: 'marked done — inventory not decremented; pass consumeDoses + itemCode to record doses used' };
    }
  }

  return Response.json({ ...task, stock });
}

export async function DELETE(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const current = await db.vaccineTask.findUnique({ where: { id: parseInt(id) }, include: { flock: true } });
  if (!current) return notFoundRes('Task');
  if (!canAccessFarm(user, current.flock.farmId)) return notFoundRes('Task');
  const task = await db.vaccineTask.delete({ where: { id: parseInt(id) } });
  await logActivity({ farmId: current.flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'vaccine.delete', detail: `${task.vaccine} (day ${task.dayNumber}) removed` });
  return Response.json({ ok: true });
}
