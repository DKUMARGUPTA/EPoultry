import { getUserFromRequest } from '@/lib/auth';
import { planLimits } from '@/lib/plans';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const user = await getUserFromRequest(req);
  if (!user) return Response.json({ error: 'Not logged in' }, { status: 401 });
  return Response.json({ user, limits: planLimits(user.plan) });
}
