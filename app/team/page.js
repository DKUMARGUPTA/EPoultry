import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { planOf } from '@/lib/plans';
import { SectionCard, Empty } from '@/components/charts';
import { TeamAdd, TeamActions } from '@/components/team-client';
import { fmtDate } from '@/lib/format';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function TeamPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');

  if (!user) {
    return (
      <>
        <h1 className="page-title">Team</h1>
        <div className="card"><Empty><b>Please log in</b> to manage your farm team — use the demo credentials on the <a className="link" href="/login">login page</a>.</Empty></div>
      </>
    );
  }

  if (user.role === 'SUPER_ADMIN') {
    return (
      <>
        <h1 className="page-title">Team</h1>
        <div className="card"><Empty>Super admins manage all platform users from the <a className="link" href="/admin">Admin Console</a>.</Empty></div>
      </>
    );
  }

  const users = await db.user.findMany({
    where: { farmId: user.farmId },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, email: true, role: true, phone: true, active: true, createdAt: true },
  });
  const farm = user.farmId ? await db.farm.findUnique({ where: { id: user.farmId } }) : null;
  const plan = planOf(farm?.plan);
  const isAdmin = user.role === 'FARM_ADMIN';

  return (
    <>
      <h1 className="page-title">Farm Team</h1>
      <div className="page-sub">{farm?.name || 'Your farm'} · {users.length}/{plan.features.teamMembers} seats used on the {plan.name} plan</div>

      <div className="stats">
        <div className="stat"><div className="v">{users.filter((u) => u.active).length}</div><div className="l">Active Users</div></div>
        <div className="stat grey"><div className="v">{users.filter((u) => u.role === 'FARM_ADMIN').length}</div><div className="l">Farm Admins</div></div>
        <div className="stat grey"><div className="v">{users.filter((u) => u.role === 'FARMER').length}</div><div className="l">Farmers / Workers</div></div>
        <div className="stat"><div className="v">{plan.features.teamMembers}</div><div className="l">Plan Seats</div></div>
      </div>

      <SectionCard
        title="Members"
        right={isAdmin ? <TeamAdd limit={`of ${plan.features.teamMembers}`} /> : null}
      >
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Phone</th><th>Joined</th><th>Status</th>{isAdmin && <th>Actions</th>}</tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><b>{u.name}</b>{u.id === user.id && <span className="chip blue" style={{ marginLeft: 6 }}>You</span>}</td>
                  <td className="muted">{u.email}</td>
                  <td><span className={`chip ${u.role === 'FARM_ADMIN' ? 'blue' : 'grey'}`}>{u.role === 'FARM_ADMIN' ? 'Farm Admin' : 'Farmer'}</span></td>
                  <td className="muted">{u.phone || '—'}</td>
                  <td className="muted">{fmtDate(u.createdAt)}</td>
                  <td><span className={`chip ${u.active ? 'green' : 'red'}`}>{u.active ? 'Active' : 'Disabled'}</span></td>
                  {isAdmin && <td>{u.id === user.id ? <span className="muted">self</span> : <TeamActions id={u.id} active={u.active} name={u.name} />}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!isAdmin && <p className="muted mt8">Only Farm Admins can add or remove team members — ask your farm admin for access changes.</p>}
      </SectionCard>

      <SectionCard title="Role guide">
        <table className="tbl">
          <thead><tr><th>Role</th><th>Can do</th></tr></thead>
          <tbody>
            <tr><td><b>Farm Admin</b></td><td className="muted">Everything: create flocks/sheds, change plan, manage team, AI settings, delete records</td></tr>
            <tr><td><b>Farmer (worker)</b></td><td className="muted">Daily operations: daily entries, scans (weight / poop / audio), mark vaccines done — cannot delete or manage team</td></tr>
            <tr><td><b>Super Admin</b></td><td className="muted">Platform owner — sees every farm, manages plans and users from the Admin Console</td></tr>
          </tbody>
        </table>
      </SectionCard>
    </>
  );
}
