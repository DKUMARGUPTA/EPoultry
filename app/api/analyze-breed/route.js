import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { suggestBreed } from '@/lib/breed';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Experimental breed suggestion.
 * Body: { features: {white, yellow, brown, black, orange, other} }
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rl = rateLimit(`scan:${user.farmId || user.id}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'AI scan rate limit reached — please wait a moment.');

  if (user.farmId && !featureEnabled(user.plan, 'breedAI')) {
    return Response.json({ error: 'Breed suggestion is a Pro feature.', upgradeRequired: true }, { status: 402 });
  }
  const body = await req.json().catch(() => null);
  if (!body?.features || typeof body.features !== 'object') {
    return Response.json({ error: 'features object is required' }, { status: 400 });
  }
  return Response.json(suggestBreed(body.features));
}
