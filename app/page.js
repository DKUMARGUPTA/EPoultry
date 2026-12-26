import Link from 'next/link';
import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { computeWelfareScore } from '@/lib/welfare';
import { actionLabel } from '@/lib/log';
import { getExpectedWeight, breedName } from '@/lib/growth';
import { phaseForDay } from '@/lib/feed';
import { LineChart, BarChart, SectionCard, RiskChip, Empty, Gauge } from '@/components/charts';
import { num, fmtDate, timeAgo } from '@/lib/format';
import { IcPlus, IcCamera, IcEgg, IcHealth, IcMicro } from '@/components/icons';

export const dynamic = 'force-dynamic';

const GRADE_COLOR = { Excellent: '#137333', Good: '#1a73e8', Watch: '#e37400', Alert: '#d93025' };

export default async function Dashboard() {
  const user = await getSessionUser();
  const farmScope = user?.farmId ? { farmId: user.farmId } : {};

  const [flocks, analyses, vaccineTasks, recentEntries, fecalScans, audioScans, eggRecords, activities] = await Promise.all([
    db.flock.findMany({ where: farmScope, include: { shed: true, entries: true, vaccines: true, feedPhases: true }, orderBy: { createdAt: 'desc' } }),
    db.analysisResult.findMany({ where: flockScopeFor(farmScope), include: { flock: true }, orderBy: { createdAt: 'desc' }, take: 5 }),
    db.vaccineTask.findMany({ where: { flock: farmScope }, include: { flock: true }, orderBy: { dueDate: 'asc' } }),
    db.dailyEntry.findMany({ where: { flock: farmScope }, include: { flock: true }, orderBy: { date: 'desc' }, take: 600 }),
    db.diseaseScan.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 3 }),
    db.audioScan.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 2 }),
    db.eggRecord.findMany({ where: farmScope, orderBy: { date: 'desc' }, take: 14 }),
    db.activityLog.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);

  const active = flocks.filter((f) => f.status === 'ACTIVE');
  const birdsAlive = active.reduce((a, f) => a + f.chickCount - f.entries.reduce((x, e) => x + e.mortality, 0), 0);
  const ages = active.map((f) => Math.max(1, Math.floor((Date.now() - new Date(f.startDate).getTime()) / 86400000) + 1));
  const avgAge = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;
  const weekAgo = Date.now() - 7 * 86400000;
  const mortality7 = recentEntries.filter((e) => new Date(e.date).getTime() >= weekAgo).reduce((a, e) => a + e.mortality, 0);
  const now = new Date();
  const dueSoon = vaccineTasks.filter((v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() - now.getTime() <= 7 * 86400000);
  const lastUniformity = analyses.find((a) => a.uniformity > 0);

  // Welfare scores per active flock (now includes AI health alert penalties)
  const flockScoped = (arr, f) => arr.filter((s) => s.flockId === f.id || s.flockId == null);
  const welfare = active
    .map((f) => ({
      flock: f,
      w: computeWelfareScore({
        flock: f, entries: f.entries, vaccines: f.vaccines,
        scans: flockScoped(fecalScans, f), audio: flockScoped(audioScans, f),
      }),
    }))
    .filter((x) => x.w);

  // Health alerts (High severity / High audio in last 7 days)
  const weekAgoD = new Date(Date.now() - 7 * 86400000);
  const healthAlerts = [
    ...fecalScans.filter((s) => s.severity !== 'Low' && new Date(s.createdAt) >= weekAgoD).map((s) => ({
      type: 'Poop Scan', level: s.severity, text: `${s.prediction} flagged (${Math.round(s.confidence)}% confidence)`, flockCode: s.flock?.code, flockId: s.flockId, at: s.createdAt,
    })),
    ...audioScans.filter((s) => s.alertLevel !== 'Low' && new Date(s.createdAt) >= weekAgoD).map((s) => ({
      type: 'Audio Scan', level: s.alertLevel, text: `Flock stress ${Math.round(s.stressScore)}/100 — unusual vocalizations`, flockCode: s.flock?.code, flockId: s.flockId, at: s.createdAt,
    })),
  ].slice(0, 4);

  const today0 = new Date().setHours(0, 0, 0, 0);
  const eggsToday = eggRecords.find((r) => new Date(r.date).setHours(0, 0, 0, 0) === today0);
  const eggs7 = eggRecords.filter((r) => new Date(r.date).getTime() > Date.now() - 7 * 86400000);
  const eggs7Total = eggs7.reduce((a, r) => a + r.collected, 0);

  // Onboarding checklist — new farms see what to set up next
  const checklist = [
    { done: flocks.length > 0, label: 'Create your first flock', href: '/flocks' },
    { done: recentEntries.length > 0, label: 'Save your first daily entry (mortality, feed, water)', href: '/flocks' },
    { done: analyses.length > 0, label: 'Run one AI photo analysis (weight + uniformity)', href: '/analyzer' },
    { done: fecalScans.length + audioScans.length > 0, label: 'Try Poop Scan or Audio health scan', href: '/scan-fecal' },
  ];
  const onboardingPending = checklist.some((c) => !c.done);

  // Growth chart: actual vs breed curve for each active flock
  const growthSeries = [];
  for (const f of active) {
    const day = Math.max(1, Math.floor((Date.now() - new Date(f.startDate).getTime()) / 86400000) + 1);
    const actual = f.entries.filter((e) => e.avgWeight).map((e) => ({ x: e.dayNumber, y: e.avgWeight }));
    if (actual.length) growthSeries.push({ name: `${f.code} actual`, color: '#1a73e8', dots: true, points: actual });
    const curve = [];
    for (let d = 0; d <= day + 3; d++) curve.push({ x: d, y: getExpectedWeight(f.breed, d).mixed });
    growthSeries.push({ name: `${breedName(f.breed)} standard`, color: '#34a853', dash: true, thin: true, points: curve });
  }

  // Mortality, last 14 days (aggregate across flocks by date)
  const days14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    days14.push({ label: `${d.getDate()}/${d.getMonth() + 1}`, value: 0, key: d.getTime() });
  }
  for (const e of recentEntries) {
    const t = new Date(e.date); t.setHours(0, 0, 0, 0);
    const slot = days14.find((x) => x.key === t.getTime());
    if (slot) slot.value += e.mortality;
  }

  return (
    <>
      <div className="flex-between">
        <div>
          <div className="page-title">{user ? `Welcome, ${user.name.split(' ')[0]}` : 'Farm Overview'}</div>
          <div className="page-sub">
            {user?.farm?.name ? `${user.farm.name} · ${user.farm.plan} plan — ` : ''}all sheds and flocks at a glance, AI-monitored
          </div>
        </div>
        <div className="row no-print">
          <Link className="btn b-blue sm" href="/flocks"><IcPlus /> New Flock</Link>
          <Link className="btn b-teal sm" href="/analyzer"><IcCamera /> Weight Scan</Link>
          <Link className="btn b-purple sm" href="/scan-fecal"><IcHealth /> Poop Scan</Link>
          <Link className="btn b-red sm" href="/scan-audio"><IcMicro /> Audio</Link>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{active.length}</div><div className="l">Active Flocks</div></div>
        <div className="stat"><div className="v">{num(birdsAlive)}</div><div className="l">Birds Alive</div></div>
        <div className="stat"><div className="v">{avgAge || '—'}</div><div className="l">Avg Age (days)</div></div>
        <div className={`stat ${mortality7 > birdsAlive * 0.02 && birdsAlive ? 'warn' : 'good'}`}><div className="v">{num(mortality7)}</div><div className="l">Mortality (7d)</div></div>
        <div className={`stat ${dueSoon.length ? 'warn' : 'good'}`}><div className="v">{dueSoon.length}</div><div className="l">Vaccines ≤ 7d</div></div>
        <div className="stat"><div className="v">{lastUniformity ? `${lastUniformity.uniformity}%` : '—'}</div><div className="l">Last Uniformity</div></div>
        <div className="stat"><div className="v">{num(eggsToday?.collected)}</div><div className="l">Eggs Today</div></div>
        <div className="stat"><div className="v">{num(eggs7Total)}</div><div className="l">Eggs (7d)</div></div>
      </div>

      {healthAlerts.length > 0 && (
        <div className="card" style={{ borderLeft: '4px solid #d93025' }}>
          <h3 style={{ color: '#d93025' }}>AI Health Alerts — action recommended</h3>
          {healthAlerts.map((a, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 0', borderBottom: i < healthAlerts.length - 1 ? '1px solid var(--border)' : 'none', flexWrap: 'wrap' }}>
              <span className={`chip ${a.level === 'High' ? 'red' : 'amber'}`}>{a.type}</span>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>{a.text}</span>
              {a.flockId && <Link className="link" href={`/flocks/${a.flockId}`}>{a.flockCode}</Link>}
              <span className="muted" style={{ marginLeft: 'auto' }}>{fmtDate(a.at)}</span>
            </div>
          ))}
        </div>
      )}

      {onboardingPending && (
        <div className="card" style={{ borderLeft: '4px solid var(--primary)' }}>
          <h3>Getting started — finish your setup</h3>
          {checklist.map((c, i) => (
            <div key={i} className="flex-between" style={{ padding: '6px 0' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}><span style={{ color: c.done ? '#137333' : '#f29900', marginRight: 8 }}>{c.done ? '✓' : '○'}</span>{c.label}</span>
              {!c.done && <Link className="link" href={c.href}>Open →</Link>}
            </div>
          ))}
        </div>
      )}

      {welfare.length > 0 && (
        <SectionCard title="Flock Welfare Scores" right={<span className="muted">mortality · feed/water · temperature · vaccines · growth</span>}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 14 }}>
            {welfare.map(({ flock, w }) => (
              <div key={flock.id} style={{ textAlign: 'center', background: '#f8f9fa', borderRadius: 12, border: '1px solid var(--border)', padding: '12px 8px' }}>
                <Gauge value={w.score} label={`${w.score}`} color={GRADE_COLOR[w.grade]} size={96} />
                <div style={{ fontWeight: 700, fontSize: 12.5 }}><Link className="link" href={`/flocks/${flock.id}`}>{flock.code}</Link></div>
                <span className={`chip ${w.grade === 'Excellent' || w.grade === 'Good' ? 'green' : w.grade === 'Watch' ? 'amber' : 'red'}`}>{w.grade}</span>
                <div className="muted" style={{ fontSize: 10.5, marginTop: 4 }}>
                  day {w.todayNum} · {num(w.alive)} alive
                  {(() => {
                    const { phase } = phaseForDay(flock.feedPhases, w.todayNum);
                    return phase ? ` · ${phase.feedType}` : '';
                  })()}
                  {flock.vaccinationMode === 'NONE' ? ' · unvaccinated' : ''}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <SectionCard title="Growth vs Breed Standard" right={<span className="muted">actual sample weights · interpolated curves</span>}>
        {growthSeries.length ? <LineChart series={growthSeries} /> : <Empty>No active flock with weight entries yet — add daily entries from a flock page.</Empty>}
      </SectionCard>

      <div className="grid2">
        <SectionCard title="Mortality — last 14 days (all flocks)">
          <BarChart data={days14} yLabel="birds" />
        </SectionCard>

        <div>
          <SectionCard title="Upcoming Vaccinations (next 7 days)">
            {dueSoon.length ? (
              <div className="tblwrap">
                <table className="tbl">
                  <thead><tr><th>Flock</th><th>Day</th><th>Vaccine</th><th>Due</th></tr></thead>
                  <tbody>
                    {dueSoon.slice(0, 6).map((v) => (
                      <tr key={v.id}>
                        <td><Link className="link" href={`/flocks/${v.flockId}`}>{v.flock.code}</Link></td>
                        <td className="num">{v.dayNumber}</td>
                        <td>{v.vaccine}</td>
                        <td className="num" style={{ color: new Date(v.dueDate) < now ? '#d93025' : undefined }}>{fmtDate(v.dueDate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>No vaccination due this week</Empty>}
          </SectionCard>

          <SectionCard title="Recent AI Scans">
            {analyses.length ? (
              <div className="tblwrap">
                <table className="tbl">
                  <thead><tr><th>Flock</th><th>Sample</th><th>Avg</th><th>Uniformity</th><th>Risk</th><th>When</th></tr></thead>
                  <tbody>
                    {analyses.map((a) => (
                      <tr key={a.id}>
                        <td>{a.flock ? <Link className="link" href={`/flocks/${a.flockId}`}>{a.flock.code}</Link> : '—'}</td>
                        <td className="num">{a.birdCount}</td>
                        <td className="num">{a.avgWeight} kg</td>
                        <td className="num">{a.uniformity}%</td>
                        <td><RiskChip level={a.riskLevel} /></td>
                        <td className="muted">{fmtDate(a.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>Run your first photo analysis from the <Link className="link" href="/analyzer">Analyzer</Link></Empty>}
          </SectionCard>

          <SectionCard title="Farm Activity" right={<span className="muted">audit trail</span>}>
            {activities.length ? (
              activities.map((a, i) => (
                <div key={a.id} style={{ display: 'flex', gap: 8, padding: '6px 0', borderBottom: i < activities.length - 1 ? '1px solid var(--border)' : 'none', alignItems: 'center' }}>
                  <span className="chip blue" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 170 }}>{actionLabel(a.action)}</span>
                  <span className="muted" style={{ flex: 1, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.detail || a.actor}</span>
                  <span className="muted" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>{timeAgo(a.createdAt)}</span>
                </div>
              ))
            ) : <Empty>Activity will appear here as your team works.</Empty>}
          </SectionCard>
        </div>
      </div>
    </>
  );
}

function flockScopeFor(scope) {
  return Object.keys(scope).length ? { flock: scope } : {};
}
