import { db } from '@/lib/db';
import { SectionCard, StatusChip, Empty } from '@/components/charts';
import { VaccineToggle } from '@/components/flock-detail';
import { fmtDate } from '@/lib/format';
import { breedName } from '@/lib/growth';
import { VACCINE_TEMPLATE } from '@/lib/vaccine';

export const dynamic = 'force-dynamic';

export default async function Vaccines() {
  const flocks = await db.flock.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { startDate: 'asc' },
    include: { vaccines: { orderBy: { dayNumber: 'asc' } } },
  });

  const now = Date.now();
  const allTasks = flocks.flatMap((f) => f.vaccines);
  const overdue = allTasks.filter((v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() < now);
  const due7 = allTasks.filter((v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() >= now && new Date(v.dueDate).getTime() <= now + 7 * 86400000);
  const done = allTasks.filter((v) => v.status === 'DONE');

  return (
    <>
      <div className="page-title">Vaccination Program</div>
      <div className="page-sub">Day-wise schedule per flock — mark done as you go. Overdue tasks are highlighted red.</div>

      <div className="stats">
        <div className={`stat ${overdue.length ? 'bad' : 'good'}`}><div className="v">{overdue.length}</div><div className="l">Overdue</div></div>
        <div className="stat warn"><div className="v">{due7.length}</div><div className="l">Due ≤ 7 days</div></div>
        <div className="stat good"><div className="v">{done.length}</div><div className="l">Completed</div></div>
        <div className="stat grey"><div className="v">{flocks.length}</div><div className="l">Active Flocks</div></div>
      </div>

      {flocks.length === 0 ? (
        <div className="card"><Empty>No active flocks — create one from the Flocks page (schedule is generated automatically).</Empty></div>
      ) : (
        flocks.map((f) => {
          const pending = f.vaccines.filter((v) => v.status === 'PENDING');
          return (
            <SectionCard key={f.id} title={`${f.code} — ${breedName(f.breed)}`} right={<span className="muted">{f.vaccines.length - pending.length}/{f.vaccines.length} done</span>}>
              <div className="tblwrap">
                <table className="tbl">
                  <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Dose</th><th>Due date</th><th>Status</th><th>Action</th></tr></thead>
                  <tbody>
                    {f.vaccines.map((v) => {
                      const late = v.status === 'PENDING' && new Date(v.dueDate).getTime() < now;
                      return (
                        <tr key={v.id} style={late ? { background: '#fce8e6' } : undefined}>
                          <td className="num"><b>{v.dayNumber}</b></td>
                          <td>{v.vaccine}{v.notes && <div className="muted" style={{ fontSize: 10 }}>{v.notes}</div>}</td>
                          <td className="muted">{v.method}</td>
                          <td className="muted">{v.dose || '—'}</td>
                          <td className="num" style={{ color: late ? '#d93025' : undefined }}>{fmtDate(v.dueDate)}{late ? ' · overdue' : ''}</td>
                          <td><StatusChip status={v.status} /></td>
                          <td><VaccineToggle task={v} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          );
        })
      )}

      <SectionCard title="Standard Template Reference" right={<span className="muted">applied automatically to every new flock</span>}>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Dose</th><th>Note</th></tr></thead>
            <tbody>
              {VACCINE_TEMPLATE.map((v) => (
                <tr key={v.dayNumber}><td className="num">{v.dayNumber}</td><td>{v.vaccine}</td><td>{v.method}</td><td className="muted">{v.dose}</td><td className="muted">{v.note}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted mt8">
          Editable default schedule for broilers in India. Disease pressure, serotype and local regulation vary —
          always confirm the final program with your veterinarian. Regenerate a flock&apos;s schedule from its detail page.
        </p>
      </SectionCard>
    </>
  );
}
