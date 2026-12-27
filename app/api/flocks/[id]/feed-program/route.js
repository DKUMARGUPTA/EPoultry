import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { buildPhasesFromPreset, phasesFromEditor, validatePhases, FEED_PRESETS } from '@/lib/feed';

export const dynamic = 'force-dynamic';

/** GET the flock's current feed program. */
export async function GET(req, { params }) {
  const { user, res } = await requireUser(req);
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;
  const phases = await db.feedPhase.findMany({ where: { flockId: flock.id }, orderBy: { startDay: 'asc' } });
  return Response.json(phases);
}

/**
 * Set the feed program for a flock — either from a named preset or from
 * custom editor rows. Body: { preset?: string } or { phases?: [{feedType, days, name?, note?, last?}] }
 */
export async function POST(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const { flock, res: flockRes } = await requireFlock(user, id);
  if (flockRes) return flockRes;

  const body = await req.json().catch(() => ({}));
  let phases = null;

  if (body.preset) {
    phases = buildPhasesFromPreset(body.preset);
  } else if (Array.isArray(body.phases) && body.phases.length) {
    phases = phasesFromEditor(body.phases);
  } else {
    return Response.json({ error: 'Provide a preset id or a phases array' }, { status: 400 });
  }

  const err = validatePhases(phases);
  if (err) return Response.json({ error: err }, { status: 400 });

  // Audit DB-03: atomic program replacement — a crash between delete and
  // create previously left the flock with NO feed program.
  const saved = await db.$transaction(async (tx) => {
    await tx.feedPhase.deleteMany({ where: { flockId: flock.id } });
    await tx.feedPhase.createMany({
      data: phases.map((ph) => ({
        flockId: flock.id,
        feedType: ph.feedType,
        name: ph.name || null,
        startDay: ph.startDay,
        endDay: ph.endDay,
        note: ph.note || null,
      })),
    });
    return tx.feedPhase.findMany({ where: { flockId: flock.id }, orderBy: { startDay: 'asc' } });
  });

  const label = saved.map((p) => `${p.feedType} d${p.startDay}–${p.endDay ?? 'sale'}`).join(', ');
  await logActivity({ farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'feed.program', detail: `${flock.code} · ${label}` });
  return Response.json({ phases: saved, presets: FEED_PRESETS.map((p) => p.id) });
}
