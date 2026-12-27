import Link from 'next/link';
import { db } from '@/lib/db';
import { getExpectedWeight, breedName } from '@/lib/growth';
import { SectionCard, StatusChip, RiskChip, Empty } from '@/components/charts';
import FlockForm from '@/components/flock-form';
import { num, kg, pct, fmtDate, flockDayNumber } from '@/lib/format';
import { redirect } from 'next/navigation';
import { getSessionUser, scopeWhere } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function Flocks() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const [flocks, sheds] = await Promise.all([
    db.flock.findMany({
      where: scopeWhere(user), // audit DB-01: farm-scoped only
      orderBy: { createdAt: 'desc' },
      include: { shed: true, entries: { orderBy: { dayNumber: 'desc' } }, analyses: { orderBy: { createdAt: 'desc' }, take: 1 } },
    }),
    db.shed.findMany({ where: scopeWhere(user), orderBy: { id: 'asc' } }),
  ]);

  return (
    <>
      <h1 className="page-title">Flocks</h1>
      <div className="page-sub">Every batch from placement to harvest — weight, mortality and health in one place</div>

      <SectionCard title="Start a new flock" right={<span className="muted">feed phases & vaccine program set per your practice</span>}>
        <FlockForm sheds={sheds} />
      </SectionCard>

      {flocks.length === 0 ? (
        <div className="card"><Empty>No flocks yet — create your first batch above.</Empty></div>
      ) : (
        <div className="card">
          <h3>All Flocks ({flocks.length})</h3>
          <div className="tblwrap">
            <table className="tbl">
              <thead>
                <tr><th>Code</th><th>Breed</th><th>Shed</th><th>Start</th><th>Day</th><th>Alive</th><th>Mortality</th><th>Latest Avg</th><th>Expected</th><th>Deviation</th><th>Uniformity</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {flocks.map((f) => {
                  const dead = f.entries.reduce((a, e) => a + e.mortality, 0);
                  const alive = f.chickCount - dead;
                  const day = flockDayNumber(f.startDate);
                  const latestW = f.entries.find((e) => e.avgWeight)?.avgWeight;
                  const expected = getExpectedWeight(f.breed, day).mixed;
                  const dev = latestW ? ((latestW - expected) / expected) * 100 : null;
                  const a = f.analyses[0];
                  return (
                    <tr key={f.id}>
                      <td><Link className="link" href={`/flocks/${f.id}`}>{f.code}</Link></td>
                      <td>{breedName(f.breed)}</td>
                      <td>{f.shed?.name || '—'}</td>
                      <td className="muted">{fmtDate(f.startDate)}</td>
                      <td className="num">{day}</td>
                      <td className="num">{num(alive)}</td>
                      <td className="num">{num(dead)} ({pct((dead / f.chickCount) * 100)})</td>
                      <td className="num">{latestW ? kg(latestW) : '—'}</td>
                      <td className="num muted">{kg(expected)}</td>
                      <td className="num" style={{ color: dev == null ? '#5f6368' : dev < -5 ? '#d93025' : dev > 5 ? '#e37400' : '#137333' }}>
                        {dev == null ? '—' : (dev > 0 ? '+' : '') + dev.toFixed(1) + '%'}
                      </td>
                      <td>{a ? <RiskChip level={a.riskLevel} /> : '—'}</td>
                      <td><StatusChip status={f.status} /></td>
                      <td><Link className="btn b-ghost sm" href={`/flocks/${f.id}`}>Open</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
