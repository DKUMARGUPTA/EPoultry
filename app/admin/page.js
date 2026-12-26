import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { actionLabel } from '@/lib/log';
import { SectionCard, Empty } from '@/components/charts';
import { FarmPlanSelect, UserAdminActions } from '@/components/admin-client';
import { fmtDate, num, inr } from '@/lib/format';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const user = await getSessionUser();

  if (!user || user.role !== 'SUPER_ADMIN') {
    return (
      <>
        <div className="page-title">Admin Console</div>
        <div className="card">
          <Empty>
            The console is for <b>Super Admins</b> only.<br />Sign in with super@taulcam.app / super123 (demo) from the <Link className="link" href="/login">login page</Link>.
          </Empty>
        </div>
      </>
    );
  }

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [farms, users, flockCount, shedCount, weightScans, fecalScans, audioScans, eggCount, scansThisMonth, activities] = await Promise.all([
    db.farm.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { flocks: true, users: true, sheds: true } } } }),
    db.user.findMany({ orderBy: { createdAt: 'desc' }, include: { farm: true } }),
    db.flock.count(),
    db.shed.count(),
    db.analysisResult.count(),
    db.diseaseScan.count(),
    db.audioScan.count(),
    db.eggRecord.count(),
    Promise.all([
      db.analysisResult.count({ where: { createdAt: { gte: monthStart } } }),
      db.diseaseScan.count({ where: { createdAt: { gte: monthStart } } }),
      db.audioScan.count({ where: { createdAt: { gte: monthStart } } }),
    ]).then((a) => a.reduce((x, y) => x + y, 0)),
    db.activityLog.findMany({ orderBy: { createdAt: 'desc' }, take: 12 }),
  ]);

  const planCounts = { FREE: 0, PRO: 0, ENTERPRISE: 0 };
  for (const f of farms) planCounts[f.plan] = (planCounts[f.plan] || 0) + 1;
  const mrr = planCounts.PRO * 1499 + planCounts.ENTERPRISE * 4999;
  const totalScans = weightScans + fecalScans + audioScans;

  return (
    <>
      <div className="flex-between">
        <div>
          <div className="page-title">Admin Console</div>
          <div className="page-sub">Platform-wide view — every farm, user and scan across TaulCam</div>
        </div>
        <span className="chip purple">SUPER ADMIN</span>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{num(farms.length)}</div><div className="l">Farms</div></div>
        <div className="stat"><div className="v">{num(users.length)}</div><div className="l">Users</div></div>
        <div className="stat"><div className="v">{num(flockCount)}</div><div className="l">Flocks</div></div>
        <div className="stat grey"><div className="v">{num(shedCount)}</div><div className="l">Sheds</div></div>
        <div className="stat good"><div className="v">{num(totalScans)}</div><div className="l">AI Scans (all time)</div></div>
        <div className="stat"><div className="v">{num(scansThisMonth)}</div><div className="l">Scans this month</div></div>
        <div className="stat"><div className="v">{planCounts.PRO}</div><div className="l">Pro Farms</div></div>
        <div className="stat good"><div className="v">{inr(mrr)}</div><div className="l">MRR (demo)</div></div>
      </div>

      <div className="grid2">
        <SectionCard title="Plan distribution">
          <table className="tbl">
            <thead><tr><th>Plan</th><th>Farms</th><th>Revenue share</th></tr></thead>
            <tbody>
              <tr><td><span className="chip grey">Free</span></td><td className="num">{planCounts.FREE}</td><td className="muted">—</td></tr>
              <tr><td><span className="chip blue">Pro · ₹1,499</span></td><td className="num">{planCounts.PRO}</td><td className="num">{inr(planCounts.PRO * 1499)}</td></tr>
              <tr><td><span className="chip purple">Enterprise · ₹4,999</span></td><td className="num">{planCounts.ENTERPRISE}</td><td className="num">{inr(planCounts.ENTERPRISE * 4999)}</td></tr>
            </tbody>
          </table>
          <div className="note mt8">
            Launch roadmap: Razorpay/UPI billing, usage-based scan billing for Enterprise, WhatsApp alerts, and the
            data-flywheel fine-tuned vision models. AI scan volume so far: {num(weightScans)} weight · {num(fecalScans)} poop · {num(audioScans)} audio · {num(eggCount)} egg records.
          </div>
        </SectionCard>

        <SectionCard title="Latest signups">
          <table className="tbl">
            <thead><tr><th>User</th><th>Farm</th><th>Role</th><th>Joined</th></tr></thead>
            <tbody>
              {users.slice(0, 7).map((u) => (
                <tr key={u.id}>
                  <td><b>{u.name}</b><div className="muted mono" style={{ fontSize: 10 }}>{u.email}</div></td>
                  <td>{u.farm?.name || '—'}</td>
                  <td><span className={`chip ${u.role === 'SUPER_ADMIN' ? 'purple' : u.role === 'FARM_ADMIN' ? 'blue' : 'grey'}`}>{u.role}</span></td>
                  <td className="muted">{fmtDate(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SectionCard>
      </div>

      <SectionCard title="All farms" right={<span className="muted">change plans instantly (demo billing)</span>}>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Farm</th><th>Owner</th><th>Location</th><th>Flocks</th><th>Sheds</th><th>Users</th><th>Joined</th><th>Plan</th></tr></thead>
            <tbody>
              {farms.map((f) => (
                <tr key={f.id}>
                  <td><b>{f.name}</b></td>
                  <td>{f.ownerName || '—'}</td>
                  <td className="muted">{f.city || '—'}</td>
                  <td className="num">{f._count.flocks}</td>
                  <td className="num">{f._count.sheds}</td>
                  <td className="num">{f._count.users}</td>
                  <td className="muted">{fmtDate(f.createdAt)}</td>
                  <td><FarmPlanSelect id={f.id} plan={f.plan} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="All users" right={<span className="muted">role + access control</span>}>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Farm</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><b>{u.name}</b></td>
                  <td className="muted mono" style={{ fontSize: 10.5 }}>{u.email}</td>
                  <td>{u.farm?.name || <span className="chip purple">Platform</span>}</td>
                  <td><span className={`chip ${u.active ? 'green' : 'red'}`}>{u.active ? 'Active' : 'Disabled'}</span></td>
                  <td className="muted">{fmtDate(u.createdAt)}</td>
                  <td><UserAdminActions id={u.id} role={u.role} active={u.active} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Platform Activity" right={<span className="muted">latest 12 events across all farms</span>}>
        {activities.length ? (
          activities.map((a, i) => (
            <div key={a.id} style={{ display: 'flex', gap: 8, padding: '6px 0', borderBottom: i < activities.length - 1 ? '1px solid var(--border)' : 'none', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="chip blue">{actionLabel(a.action)}</span>
              <span style={{ fontSize: 12, fontWeight: 600 }}>{a.farmName || 'Platform'}</span>
              <span className="muted" style={{ flex: 1, fontSize: 11.5 }}>{a.detail || ''}</span>
              <span className="muted mono" style={{ fontSize: 10 }}>{a.actor}</span>
              <span className="muted" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>{fmtDate(a.createdAt)}</span>
            </div>
          ))
        ) : <Empty>No activity recorded yet.</Empty>}
      </SectionCard>
    </>
  );
}
