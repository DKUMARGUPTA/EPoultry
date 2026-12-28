import { db } from '@/lib/db';
import { SectionCard, StatusChip } from '@/components/charts';
import ShedForm, { DeleteShed } from '@/components/shed-forms';
import { num, flockDayNumber } from '@/lib/format';
import { redirect } from 'next/navigation';
import { getSessionUser, scopeWhere } from '@/lib/auth';
import { breedName } from '@/lib/growth';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sheds — EPoultry' };

export default async function Sheds() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const sheds = await db.shed.findMany({ where: scopeWhere(user), orderBy: { id: 'asc' }, include: { flocks: { include: { entries: true } } } });

  return (
    <>
      <h1 className="page-title">Sheds</h1>
      <div className="page-sub">Infrastructure overview — capacity, occupancy and current tenants</div>

      <SectionCard title="Add a new shed">
        <ShedForm />
      </SectionCard>

      {sheds.length === 0 ? (
        <div className="card"><div className="empty">No sheds yet. Add your first shed above.</div></div>
      ) : (
        <div className="grid2">
          {sheds.map((s) => {
            const activeFlocks = s.flocks.filter((f) => f.status === 'ACTIVE');
            const occupied = activeFlocks.reduce((a, f) => a + f.chickCount - f.entries.reduce((x, e) => x + e.mortality, 0), 0);
            const util = s.capacity ? Math.min(100, (occupied / s.capacity) * 100) : 0;
            const barClass = util > 95 ? 'full' : util > 80 ? 'warn' : '';
            const density = s.areaM2 ? occupied / s.areaM2 : null;
            const densityCls = density == null ? 'grey' : density > 14 ? 'bad' : density > 12 ? 'warn' : 'good';
            return (
              <SectionCard key={s.id} title={s.name} right={<span className="muted">capacity {num(s.capacity)}{s.areaM2 ? ` · ${s.areaM2} m²` : ''}</span>}>
                <div className="stats" style={{ marginBottom: 8 }}>
                  <div className="stat"><div className="v">{activeFlocks.length}</div><div className="l">Active Flocks</div></div>
                  <div className="stat"><div className="v">{num(occupied)}</div><div className="l">Birds Inside</div></div>
                  <div className="stat grey"><div className="v">{util.toFixed(0)}%</div><div className="l">Occupancy</div></div>
                  <div className={`stat ${densityCls}`}><div className="v">{density ? density.toFixed(1) : '—'}</div><div className="l">Birds / m²</div></div>
                </div>
                <div className="bar"><div className={barClass} style={{ width: `${Math.max(util, 2)}%` }} /></div>
                {density != null && density > 14 && (
                  <div className="warning mt8">Stocking density above 14 birds/m² — welfare and FCR suffer in hot weather. Consider partial thinning at 1.6-1.8 kg.</div>
                )}
                <div className="mt12">
                  {s.flocks.length === 0 && <div className="muted">No flocks placed here yet.</div>}
                  {s.flocks.map((f) => (
                    <div key={f.id} className="flex-between" style={{ padding: '7px 0', borderBottom: '1px solid #eee' }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{f.code} · {breedName(f.breed)}</span>
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <StatusChip status={f.status} />
                        {f.status === 'ACTIVE' && <span className="muted">Day {flockDayNumber(f.startDate)}</span>}
                        {!f.status && null}
                      </span>
                    </div>
                  ))}
                </div>
                {s.notes && <p className="muted mt8">{s.notes}</p>}
                <div className="mt12 no-print"><DeleteShed id={s.id} /></div>
              </SectionCard>
            );
          })}
        </div>
      )}
    </>
  );
}
