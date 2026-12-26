import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { checkScanQuota } from '@/lib/plans';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/** Save a completed analysis payload against a flock (Analyzer "Save to Flock"). */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  // Audit SEC-08: unbounded row creation — this save path had no rate limit
  // and BETA_FREE makes the quota a no-op, so one account could fill the DB.
  const rl = rateLimit(`save:${clientIp(req)}:${user.farmId}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl);
  const quotaRes = await checkScanQuota(user);
  if (quotaRes) return quotaRes;

  const body = await req.json().catch(() => null);
  if (!body?.flockId || !body?.payload) return Response.json({ error: 'flockId and payload are required' }, { status: 400 });
  const { flock, res: flockRes } = await requireFlock(user, body.flockId);
  if (flockRes) return flockRes;

  const p = body.payload;
  if (!p.count) return Response.json({ error: 'Nothing to save — no birds detected' }, { status: 400 });

  // Teach Mode (audit C1): demo-mode scans carry NO real weights — persisting
  // them would write bogus weight rows and poison weight trends. The flock
  // must be calibrated first; only calibrated/external scans are recordable.
  if (p.showKg === false || p.avgWeight == null) {
    return Response.json({ error: 'This scan has no calibrated weights (demo mode). Calibrate the flock — weigh 3-5 birds — then save a calibrated scan.' }, { status: 400 });
  }

  // Audit H5 hardening: the client payload is untrusted — clamp every number
  // to plausible broiler ranges before persisting (keeps a malicious client
  // from injecting absurd weights/counts into analytics and training data).
  const num = (v, lo, hi, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  const str = (v, cap) => (typeof v === 'string' && v ? v.slice(0, cap) : null);
  const count = Math.round(num(p.count, 1, 20000));
  const avg = num(p.avgWeight, 0.05, 10, 0);
  const minRaw = num(p.minWeight, 0.02, 10, avg);
  const maxRaw = num(p.maxWeight, 0.02, 12, avg);
  const row = await db.analysisResult.create({
    data: {
      flockId: flock.id,
      birdCount: count,
      avgWeight: avg,
      minWeight: Math.min(minRaw, avg),
      maxWeight: Math.max(maxRaw, avg),
      uniformity: num(p.uniformity, 0, 100, 0),
      cvPercent: num(p.cvPercent, 0, 100, 0),
      smallCount: Math.round(num(p.smallCount, 0, count, 0)),
      riskLevel: ['Low', 'Medium', 'High', 'Unknown'].includes(p.riskLevel) ? p.riskLevel : 'Unknown',
      engine: str(p.engine, 40) || 'client-reported',
      recommendations: JSON.stringify(Array.isArray(p.recommendations) ? p.recommendations.slice(0, 10).map((r) => String(r).slice(0, 300)) : []),
      birdDetails: JSON.stringify(Array.isArray(p.birds) ? p.birds.slice(0, 200) : []),
    },
  });
  await logActivity({
    farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'scan.save', detail: `${flock.code} · ${count} birds · avg ${avg} kg`,
  });
  return Response.json({ ok: true, id: row.id }, { status: 201 });
}
