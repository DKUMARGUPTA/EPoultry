import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { SectionCard } from '@/components/charts';
import PricingClient from '@/components/pricing-client';

export const dynamic = 'force-dynamic';

export default async function PricingPage() {
  const user = await getSessionUser();
  const farm = user?.farmId ? await db.farm.findUnique({ where: { id: user.farmId } }) : null;
  const currentPlan = farm?.plan || 'FREE';
  const isAdmin = user?.role === 'FARM_ADMIN' || user?.role === 'SUPER_ADMIN';

  return (
    <>
      <div className="page-title">Plans &amp; Pricing</div>
      <div className="page-sub">
        {farm ? `${farm.name} is currently on the ${currentPlan} plan` : 'Simple, per-farm pricing — start free, upgrade as you grow'}
      </div>
      <PricingClient currentPlan={currentPlan} isAdmin={isAdmin} />
      <SectionCard title="What counts as an AI scan?">
        <p className="muted" style={{ lineHeight: 1.8 }}>
          One scan = one flock photo weight analysis, one Poop Scan screening, or one audio health scan. Daily entries, reports,
          charts and team management are unlimited on every plan. Quota resets on the 1st of each month.
        </p>
      </SectionCard>
    </>
  );
}
