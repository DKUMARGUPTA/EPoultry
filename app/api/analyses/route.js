import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { checkScanQuota } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** Save a completed analysis payload against a flock (Analyzer "Save to Flock"). */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const quotaRes = await checkScanQuota(user);
  if (quotaRes) return quotaRes;

  const body = await req.json().catch(() => null);
  if (!body?.flockId || !body?.payload) return Response.json({ error: 'flockId and payload are required' }, { status: 400 });
  const { flock, res: flockRes } = await requireFlock(user, body.flockId);
  if (flockRes) return flockRes;

  const p = body.payload;
  if (!p.count) return Response.json({ error: 'Nothing to save — no birds detected' }, { status: 400 });
  const row = await db.analysisResult.create({
    data: {
      flockId: flock.id,
      birdCount: p.count,
      avgWeight: p.avgWeight ?? 0,
      minWeight: p.minWeight ?? 0,
      maxWeight: p.maxWeight ?? 0,
      uniformity: p.uniformity ?? 0,
      cvPercent: p.cvPercent ?? 0,
      smallCount: p.smallCount ?? 0,
      riskLevel: p.riskLevel ?? 'Unknown',
      engine: p.engine || 'builtin-heuristic-v2',
      recommendations: JSON.stringify(p.recommendations || []),
      birdDetails: JSON.stringify(p.birds || []),
    },
  });
  await logActivity({
    farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'scan.save', detail: `${flock.code} · ${p.count} birds · avg ${p.avgWeight ?? '?'} kg`,
  });
  return Response.json({ ok: true, id: row.id }, { status: 201 });
}
