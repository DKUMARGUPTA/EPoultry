import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';
import { buildPhasesFromPreset, phasesFromEditor, validatePhases, FEED_PRESETS } from '@/lib/feed';

export const dynamic = 'force-dynamic';

/** GET the flock's current feed program. */
export async function GET(req, { params }) {
  const { id } = await params;
  const phases = await db.feedPhase.findMany({ where: { flockId: parseInt(id) }, orderBy: { startDay: 'asc' } });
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
  const flockId = parseInt(id);
  const flock = await db.flock.findUnique({ where: { id: flockId } });
  if (!flock) return Response.json({ error: 'Flock not found' }, { status: 404 });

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

  await db.feedPhase.deleteMany({ where: { flockId } });
  await db.feedPhase.createMany({
    data: phases.map((ph) => ({
      flockId,
      feedType: ph.feedType,
      name: ph.name || null,
      startDay: ph.startDay,
      endDay: ph.endDay,
      note: ph.note || null,
    })),
  });

  const saved = await db.feedPhase.findMany({ where: { flockId }, orderBy: { startDay: 'asc' } });
  const label = saved.map((p) => `${p.feedType} d${p.startDay}–${p.endDay ?? 'sale'}`).join(', ');
  await logActivity({ farmId: user.farmId, userId: user.id, actor: user.name, action: 'feed.program', detail: `${flock.code} · ${label}` });
  return Response.json({ phases: saved, presets: FEED_PRESETS.map((p) => p.id) });
}
