import { db } from '@/lib/db';
import { requireUser, requireFlock, scopeWhere } from '@/lib/auth';
import { rateLimit, tooManyRequests, clientIp, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * Data flywheel — confirmed (photo-count, verified-weight) pairs that will be
 * used to fine-tune future TaulCam vision models.
 * POST: { flockId?, birdCount, avgWeight, breed?, age? }
 *
 * Audit C4 fix: GET previously had NO authentication and leaked flock details
 * + bird counts + weights to anonymous visitors. Now: session required and
 * results scoped to the caller's farm (super admins see all).
 */
export async function GET(req) {
  const { user, res } = await requireUser(req);
  if (res) return res;

  const base = { orderBy: { createdAt: 'desc' }, take: 20, include: { flock: true } };
  let count;
  let latest;
  if (user.farmId == null) {
    // Super admin — global view
    [count, latest] = await Promise.all([
      db.trainingSample.count(),
      db.trainingSample.findMany(base),
    ]);
  } else {
    const ownFlockIds = (await db.flock.findMany({ where: scopeWhere(user), select: { id: true } })).map((f) => f.id);
    const where = { flockId: { in: ownFlockIds } };
    [count, latest] = await Promise.all([
      db.trainingSample.count({ where }),
      db.trainingSample.findMany({ ...base, where }),
    ]);
  }
  return Response.json({ count, latest });
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  // Audit SEC-08: rate-limit training sample writes (row-creation abuse path).
  const rl = rateLimit(`train:${clientIp(req)}:${user.farmId}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl);

  const body = await req.json().catch(() => null);
  const birdCount = parseInt(body?.birdCount);
  const avgWeight = parseFloat(body?.avgWeight);
  if (!birdCount || birdCount <= 0 || !avgWeight || avgWeight <= 0) {
    return Response.json({ error: 'birdCount and avgWeight are required' }, { status: 400 });
  }
  // Sanity clamps — training data must stay plausible (audit H5 class).
  if (birdCount > 50000 || avgWeight < 0.05 || avgWeight > 10) {
    return Response.json({ error: 'birdCount must be ≤ 50000 and avgWeight between 0.05 and 10 kg' }, { status: 400 });
  }
  const age = body.age ? parseInt(body.age) : null;
  if (age != null && (Number.isNaN(age) || age < 0 || age > 400)) {
    return Response.json({ error: 'age must be between 0 and 400 days' }, { status: 400 });
  }
  const breed = body.breed ? String(body.breed).trim().slice(0, 40) : null;
  const source = ['analyzer', 'manual'].includes(body.source) ? body.source : 'analyzer';

  // Audit C3 fix: a supplied flockId must belong to the caller's farm.
  let flockId = null;
  if (body.flockId) {
    const { flock, res: flockRes } = await requireFlock(user, body.flockId);
    if (flockRes) return flockRes;
    flockId = flock.id;
  }

  const sample = await db.trainingSample.create({
    data: {
      flockId,
      birdCount,
      avgWeight,
      breed,
      age,
      source,
    },
  });
  const count = await db.trainingSample.count();
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'sample.training', detail: `${birdCount} birds · ${avgWeight} kg` });
  return Response.json({ ok: true, sample, count }, { status: 201 });
}
