import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { SectionCard, BarChart, Empty } from '@/components/charts';
import { EggForm, EggDelete } from '@/components/egg-client';
import { ExportCsv } from '@/components/export-tools';
import { fmtDate, num, inr } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const SIZE_PRICE = { small: 3.4, medium: 4.1, large: 4.6, xl: 5.2 }; // INR per egg — editable reference

export default async function EggsPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const farmId = user?.farmId || null;
  const farm = farmId ? await db.farm.findUnique({ where: { id: farmId } }) : null;

  if (farmId && !featureEnabled(farm?.plan || 'FREE', 'eggModule')) {
    return (
      <>
        <div className="page-title">Egg Production</div>
        <div className="page-sub">Collection, grading and income tracking for layer units</div>
        <div className="card">
          <Empty>
            The Egg Production module is part of the <b>Pro</b> plan.<br /><br />
            <Link className="btn b-blue" href="/pricing">See Plans & Upgrade</Link>
          </Empty>
        </div>
      </>
    );
  }

  const records = await db.eggRecord.findMany({
    where: farmId ? { farmId } : {},
    orderBy: { date: 'desc' },
    take: 120,
  });

  const today = new Date().setHours(0, 0, 0, 0);
  const todayRec = records.find((r) => new Date(r.date).setHours(0, 0, 0, 0) === today);
  const last7 = records.filter((r) => new Date(r.date).setHours(0, 0, 0, 0) > today - 7 * 86400000);
  const total7 = last7.reduce((a, r) => a + r.collected, 0);
  const broken7 = last7.reduce((a, r) => a + r.broken, 0);
  const saleable = total7 - broken7;
  const income7 = last7.reduce((a, r) => a + r.small * SIZE_PRICE.small + r.medium * SIZE_PRICE.medium + r.large * SIZE_PRICE.large + r.xl * SIZE_PRICE.xl, 0);
  const avgDaily = last7.length ? Math.round(total7 / last7.length) : 0;
  const breakagePct = total7 ? ((broken7 / total7) * 100).toFixed(1) : '—';

  // 14-day chart
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    const rec = records.find((r) => new Date(r.date).setHours(0, 0, 0, 0) === d.getTime());
    days.push({ label: `${d.getDate()}/${d.getMonth() + 1}`, value: rec?.collected || 0 });
  }
  const sizes = last7.reduce(
    (a, r) => ({ small: a.small + r.small, medium: a.medium + r.medium, large: a.large + r.large, xl: a.xl + r.xl }),
    { small: 0, medium: 0, large: 0, xl: 0 }
  );

  return (
    <>
      <div className="flex-between">
        <div>
          <div className="page-title">Egg Production</div>
          <div className="page-sub">Daily collection, grading and revenue — built for layer units</div>
        </div>
        <ExportCsv
          filename="egg-production.csv"
          label="Export CSV"
          rows={records.map((r) => ({ date: new Date(r.date).toISOString().slice(0, 10), collected: r.collected, broken: r.broken, small: r.small, medium: r.medium, large: r.large, xl: r.xl, notes: r.notes || '' }))}
        />
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{num(todayRec?.collected)}</div><div className="l">Today&apos;s Eggs</div></div>
        <div className="stat"><div className="v">{num(avgDaily)}</div><div className="l">Avg / Day (7d)</div></div>
        <div className="stat"><div className="v">{num(total7)}</div><div className="l">Collected (7d)</div></div>
        <div className={`stat ${Number(breakagePct) > 3 ? 'warn' : 'good'}`}><div className="v">{breakagePct}%</div><div className="l">Breakage (7d)</div></div>
        <div className="stat good"><div className="v">{inr(income7)}</div><div className="l">Est. Value (7d)</div></div>
      </div>

      <SectionCard title="Collection — last 14 days">
        {records.length ? <BarChart data={days} color="#00897b" yLabel="eggs" /> : <Empty>No egg records yet — add today&apos;s collection below.</Empty>}
      </SectionCard>

      <div className="grid2">
        <SectionCard title="Size mix — last 7 days">
          <table className="tbl">
            <thead><tr><th>Size</th><th>Eggs</th><th>Share</th><th>Reference ₹/egg</th><th>Value</th></tr></thead>
            <tbody>
              {[['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['xl', 'X-Large']].map(([k, label]) => {
                const v = sizes[k];
                const share = total7 - broken7 ? ((v / Math.max(1, total7 - broken7)) * 100).toFixed(0) + '%' : '—';
                return (
                  <tr key={k}>
                    <td>{label}</td><td className="num">{num(v)}</td><td className="num">{share}</td>
                    <td className="num">₹{SIZE_PRICE[k].toFixed(1)}</td><td className="num">{inr(v * SIZE_PRICE[k])}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted mt8">Reference prices for estimate only — edit per your local market rate.</p>
        </SectionCard>

        <SectionCard title="Add today's collection">
          <EggForm />
        </SectionCard>
      </div>

      <SectionCard title="Record history" right={<span className="muted">{records.length} records</span>}>
        {records.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Collected</th><th>Broken</th><th>S</th><th>M</th><th>L</th><th>XL</th><th>Notes</th><th></th></tr></thead>
              <tbody>
                {records.slice(0, 40).map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.date)}</td>
                    <td className="num"><b>{num(r.collected)}</b></td>
                    <td className="num">{r.broken}</td>
                    <td className="num">{r.small}</td>
                    <td className="num">{r.medium}</td>
                    <td className="num">{r.large}</td>
                    <td className="num">{r.xl}</td>
                    <td className="muted">{r.notes || '—'}</td>
                    <td><EggDelete id={r.id} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No records yet.</Empty>}
      </SectionCard>
    </>
  );
}
