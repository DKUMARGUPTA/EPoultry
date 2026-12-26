import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

/**
 * Data flywheel — confirmed (photo-count, verified-weight) pairs that will be
 * used to fine-tune future TaulCam vision models.
 * POST: { flockId?, birdCount, avgWeight, breed?, age? }
 */
export async function GET() {
  const [count, latest] = await Promise.all([
    db.trainingSample.count(),
    db.trainingSample.findMany({ orderBy: { createdAt: 'desc' }, take: 20, include: { flock: true } }),
  ]);
  return Response.json({ count, latest });
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;

  const body = await req.json().catch(() => null);
  const birdCount = parseInt(body?.birdCount);
  const avgWeight = parseFloat(body?.avgWeight);
  if (!birdCount || birdCount <= 0 || !avgWeight || avgWeight <= 0) {
    return Response.json({ error: 'birdCount and avgWeight are required' }, { status: 400 });
  }
  const sample = await db.trainingSample.create({
    data: {
      flockId: body.flockId ? parseInt(body.flockId) : null,
      birdCount,
      avgWeight,
      breed: body.breed || null,
      age: body.age ? parseInt(body.age) : null,
      source: body.source || 'analyzer',
    },
  });
  const count = await db.trainingSample.count();
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'sample.training', detail: `${birdCount} birds · ${avgWeight} kg` });
  return Response.json({ ok: true, sample, count }, { status: 201 });
}
