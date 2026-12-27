import { db } from '@/lib/db';
import AnalyzerClient from '@/components/analyzer-client';
import { flockDayNumber } from '@/lib/format';
import { redirect } from 'next/navigation';
import { getSessionUser, scopeWhere } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function AnalyzerPage({ searchParams }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const sp = await searchParams;
  const flocks = await db.flock.findMany({ where: { status: 'ACTIVE', ...scopeWhere(user) }, orderBy: { createdAt: 'desc' } });

  const initial = {
    flockId: sp.flockId || '',
    breed: sp.breed || 'Cobb430Y',
    age: sp.age ? parseInt(sp.age) : 25,
  };
  // Derive age from the linked flock's placement date when available
  const linked = flocks.find((f) => String(f.id) === String(initial.flockId));
  if (linked) {
    initial.breed = linked.breed;
    initial.age = flockDayNumber(linked.startDate);
  }

  const flockOptions = flocks.map((f) => ({
    id: f.id,
    code: f.code,
    breed: f.breed,
    age: flockDayNumber(f.startDate),
  }));

  return <AnalyzerClient flockOptions={flockOptions} initial={initial} />;
}
