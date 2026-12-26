import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import FcrClient from '@/components/fcr-client';
import { flockDayNumber } from '@/lib/format';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'FCR & Cost Calculator — TaulCam' };

export default async function FcrPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const flocks = await db.flock.findMany({
    where: user?.farmId ? { farmId: user.farmId } : {},
    orderBy: { createdAt: 'desc' },
    include: { entries: { orderBy: { dayNumber: 'asc' } } },
    take: 30,
  });

  const options = flocks.map((f) => {
    const dead = f.entries.reduce((a, e) => a + e.mortality, 0);
    const daysAsc = [...f.entries].sort((a, b) => a.dayNumber - b.dayNumber);
    const last = daysAsc[daysAsc.length - 1];
    return {
      id: f.id,
      code: f.code,
      breed: f.breed,
      chickCount: f.chickCount,
      chickCost: f.chickCost,
      day: flockDayNumber(f.startDate),
      lastDayNumber: last?.dayNumber || flockDayNumber(f.startDate),
      alive: Math.max(0, f.chickCount - dead),
      dead,
      feed: f.entries.reduce((a, e) => a + (e.feedKg || 0), 0),
      water: f.entries.reduce((a, e) => a + (e.waterL || 0), 0),
      latestWeight: [...daysAsc].reverse().find((e) => e.avgWeight)?.avgWeight || null,
      // last-14-days feed-per-bird trend (for the inline chart)
      trend: daysAsc.slice(-14).map((e) => {
        const aliveAtDay = Math.max(1, f.chickCount - daysAsc.filter((x) => x.dayNumber <= e.dayNumber).reduce((a, x) => a + x.mortality, 0));
        return { day: e.dayNumber, feedPerBird: aliveAtDay > 0 ? Math.round(((e.feedKg || 0) / aliveAtDay) * 1000) / 1000 : 0, mortality: e.mortality };
      }),
    };
  });

  return (
    <>
      <div className="page-title">FCR, Cost &amp; Profit Engine</div>
      <div className="page-sub">
        Live-weight FCR vs breed benchmark, European Production Efficiency Factor, full cost breakdown, break-even ₹/kg and
        harvest projection — the numbers your integrator/dealer will ask for.
      </div>
      <FcrClient flocks={options} />
    </>
  );
}
