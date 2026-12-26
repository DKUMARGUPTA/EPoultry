import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Platform-wide statistics for the Super Admin console. */
export async function GET(req) {
  const { res } = await requireUser(req, 'SUPER_ADMIN');
  if (res) return res;

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [farms, users, flocks, sheds, eggs, weightScans, fecalScans, audioScans, newFarmsThisMonth, scansThisMonth] = await Promise.all([
    db.farm.count(),
    db.user.count(),
    db.flock.count(),
    db.shed.count(),
    db.eggRecord.count(),
    db.analysisResult.count(),
    db.diseaseScan.count(),
    db.audioScan.count(),
    db.farm.count({ where: { createdAt: { gte: monthStart } } }),
    Promise.all([
      db.analysisResult.count({ where: { createdAt: { gte: monthStart } } }),
      db.diseaseScan.count({ where: { createdAt: { gte: monthStart } } }),
      db.audioScan.count({ where: { createdAt: { gte: monthStart } } }),
    ]).then((a) => a.reduce((x, y) => x + y, 0)),
  ]);

  const planRows = await db.farm.groupBy({ by: ['plan'], _count: { _all: true } });
  const plans = Object.fromEntries(planRows.map((r) => [r.plan, r._count._all]));
  const mrrInr = (plans.PRO || 0) * 1499 + (plans.ENTERPRISE || 0) * 4999;

  const [recentFarms, recentUsers] = await Promise.all([
    db.farm.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { _count: { select: { flocks: true, users: true } } } }),
    db.user.findMany({ orderBy: { createdAt: 'desc' }, take: 8, include: { farm: true } }),
  ]);

  return Response.json({
    totals: { farms, users, flocks, sheds, eggs, weightScans, fecalScans, audioScans, newFarmsThisMonth, scansThisMonth, mrrInr },
    plans,
    recentFarms,
    recentUsers,
  });
}
