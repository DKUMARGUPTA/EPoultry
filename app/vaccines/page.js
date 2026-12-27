import { db } from '@/lib/db';
import { SectionCard, StatusChip, Empty } from '@/components/charts';
import { VaccineRowActions } from '@/components/vaccine-program';
import { fmtDate } from '@/lib/format';
import { breedName } from '@/lib/growth';
import { VACCINE_PROGRAMS } from '@/lib/vaccine';
import { phaseForDay } from '@/lib/feed';
import { redirect } from 'next/navigation';
import { getSessionUser, scopeWhere } from '@/lib/auth';
import { flockDayNumber } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function Vaccines() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const flocks = await db.flock.findMany({
    where: { status: 'ACTIVE', ...scopeWhere(user) },
    orderBy: { startDate: 'asc' },
    include: { vaccines: { orderBy: { dayNumber: 'asc' } }, feedPhases: true },
  });

  const now = Date.now();
  const allTasks = flocks.flatMap((f) => f.vaccines);
  const overdue = allTasks.filter((v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() < now);
  const due7 = allTasks.filter((v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() >= now && new Date(v.dueDate).getTime() <= now + 7 * 86400000);
  const done = allTasks.filter((v) => v.status === 'DONE');
  const unvaccinated = flocks.filter((f) => f.vaccinationMode === 'NONE').length;

  return (
    <>
      <h1 className="page-title">Vaccination Program</h1>
      <div className="page-sub">
        Day-wise schedule per flock — mark done as you go. Every farm runs its own practice: full program, minimal ND+IBD, custom doses, or no vaccination with strict biosecurity.
      </div>

      <div className="stats">
        <div className={`stat ${overdue.length ? 'bad' : 'good'}`}><div className="v">{overdue.length}</div><div className="l">Overdue</div></div>
        <div className="stat warn"><div className="v">{due7.length}</div><div className="l">Due ≤ 7 days</div></div>
        <div className="stat good"><div className="v">{done.length}</div><div className="l">Completed</div></div>
        <div className="stat grey"><div className="v">{flocks.length}</div><div className="l">Active Flocks</div></div>
        {unvaccinated > 0 && <div className="stat" style={{ borderLeft: '4px solid #d93025' }}><div className="v">{unvaccinated}</div><div className="l">Biosecurity-only</div></div>}
      </div>

      {flocks.length === 0 ? (
        <div className="card"><Empty>No active flocks — create one from the Flocks page (program is created automatically per your practice).</Empty></div>
      ) : (
        flocks.map((f) => {
          const pending = f.vaccines.filter((v) => v.status === 'PENDING');
          const day = Math.max(1, flockDayNumber(f.startDate));
          const { phase } = phaseForDay(f.feedPhases, day);
          const modeChip = f.vaccinationMode === 'NONE'
            ? <span className="chip red">No vaccination — biosecurity only</span>
            : f.vaccinationMode === 'CUSTOM'
              ? <span className="chip amber">Custom program</span>
              : <span className="chip blue">Standard template</span>;
          return (
            <SectionCard
              key={f.id}
              title={`${f.code} — ${breedName(f.breed)}`}
              right={<span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>{modeChip}<span className="muted">day {day}{phase ? ` · ${phase.feedType}` : ''}</span></span>}
            >
              {f.vaccinationMode === 'NONE' ? (
                <div className="note">
                  <b>This batch is unvaccinated.</b> There is no dose schedule — protection depends entirely on daily biosecurity.
                  The flock page playbook rotates one biosecurity task per day (footbath, water sanitation, perimeter, litter,
                  dead-bird disposal, visitor control). Watch for gasping, twisted necks, green droppings or sudden mortality
                  spikes and call your vet immediately. If disease pressure rises, switch to a program from the flock page.
                </div>
              ) : f.vaccines.length === 0 ? (
                <Empty>No doses yet — pick a program (full / minimal / custom) from the flock page.</Empty>
              ) : (
                <>
                  <div className="tblwrap">
                    <table className="tbl">
                      <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Dose</th><th>Due date</th><th>Status</th><th>Action</th></tr></thead>
                      <tbody>
                        {f.vaccines.map((v) => {
                          const late = v.status === 'PENDING' && new Date(v.dueDate).getTime() < now;
                          return (
                            <tr key={v.id} style={late ? { background: '#fce8e6' } : undefined}>
                              <td className="num"><b>{v.dayNumber}</b></td>
                              <td>
                                {v.vaccine}
                                {v.notes && <div className="muted" style={{ fontSize: 10 }}>{v.notes}</div>}
                                {v.status === 'SKIPPED' && <div style={{ fontSize: 10, color: '#e37400' }}>Skipped{v.skippedReason ? ` — ${v.skippedReason}` : ' — no reason recorded'}</div>}
                              </td>
                              <td className="muted">{v.method}</td>
                              <td className="muted">{v.dose || '—'}</td>
                              <td className="num" style={{ color: late ? '#d93025' : undefined }}>{fmtDate(v.dueDate)}{late ? ' · overdue' : ''}</td>
                              <td><StatusChip status={v.status} /></td>
                              <td><VaccineRowActions task={v} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="muted mt8">{f.vaccines.length - pending.length}/{f.vaccines.length} doses done — manage programs, add custom doses and record skip reasons from the flock page.</p>
                </>
              )}
            </SectionCard>
          );
        })
      )}

      <SectionCard title="Available Programs" right={<span className="muted">applied per flock from its detail page — follow your vet for the final call</span>}>
        <div className="grid2">
          {Object.values(VACCINE_PROGRAMS).map((p) => (
            <div key={p.id} className="note" style={{ marginBottom: 0 }}>
              <b>{p.label}</b>
              <div className="tblwrap mt8">
                <table className="tbl">
                  <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Dose</th></tr></thead>
                  <tbody>
                    {p.items.map((v) => (
                      <tr key={v.dayNumber}><td className="num">{v.dayNumber}</td><td>{v.vaccine}</td><td className="muted">{v.method}</td><td className="muted">{v.dose}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted mt8">{p.desc} Disease pressure, serotype and local regulation vary — always confirm with your veterinarian.</p>
            </div>
          ))}
          <div className="note" style={{ marginBottom: 0 }}>
            <b>Biosecurity-only (no vaccination)</b>
            <p className="muted mt8">
              Some farms deliberately skip vaccination and rely on strict biosecurity — closed sheds, footbaths, water sanitation,
              visitor bans and dead-bird disposal. The app supports this fully: the batch gets a daily rotating biosecurity task,
              ND/IBD symptom watch alerts from day 10–35, and a welfare-score risk flag so it stays visible.
            </p>
          </div>
        </div>
      </SectionCard>
    </>
  );
}
