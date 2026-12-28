import Link from 'next/link';
import { db } from '@/lib/db';
import { getSessionUser, scopeWhere } from '@/lib/auth';
import { computeWelfareScore } from '@/lib/welfare';
import { actionLabel } from '@/lib/log';
import { getExpectedWeight, breedName } from '@/lib/growth';
import { phaseForDay } from '@/lib/feed';
import { LineChart, BarChart, SectionCard, RiskChip, Empty, Gauge } from '@/components/charts';
import { num, kg, fmtDate, timeAgo, flockDayNumber } from '@/lib/format';
import { IcPlus, IcCamera, IcEgg, IcHealth, IcMicro, IcBird, IcCalc, IcUsers, IcAlert } from '@/components/icons';

export const dynamic = 'force-dynamic';

const GRADE_COLOR = { Excellent: '#137333', Good: '#1a73e8', Watch: '#e37400', Alert: '#d93025' };

export default async function Dashboard() {
  const user = await getSessionUser();
  // Anonymous visitors get the public landing — no farm data is queried or shown.
  if (!user) return <Landing />;
  const farmScope = scopeWhere(user); // audit DB-01: no global reads for farmless users

  const [flocks, analyses, vaccineTasks, recentEntries, fecalScans, audioScans, eggRecords, activities] = await Promise.all([
    db.flock.findMany({ where: farmScope, include: { shed: true, entries: true, vaccines: true, feedPhases: true }, orderBy: { createdAt: 'desc' } }),
    db.analysisResult.findMany({
      where: flockScopeFor(farmScope),
      // audit DB-09: select only rendered fields — never ship birdDetails blobs to the browser
      select: { id: true, flockId: true, birdCount: true, avgWeight: true, uniformity: true, riskLevel: true, createdAt: true, flock: { select: { id: true, code: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    db.vaccineTask.findMany({
      where: { flock: farmScope, status: 'PENDING', dueDate: { lte: new Date(Date.now() + 7 * 86400000) } }, // audit DB-08: bounded working set
      include: { flock: true },
      orderBy: { dueDate: 'asc' },
      take: 50,
    }),
    db.dailyEntry.findMany({ where: { flock: farmScope }, include: { flock: true }, orderBy: { date: 'desc' }, take: 600 }),
    db.diseaseScan.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 3 }),
    db.audioScan.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 2 }),
    db.eggRecord.findMany({ where: farmScope, orderBy: { date: 'desc' }, take: 14 }),
    db.activityLog.findMany({ where: farmScope, orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);

  const active = flocks.filter((f) => f.status === 'ACTIVE');
  const birdsAlive = active.reduce((a, f) => a + f.chickCount - f.entries.reduce((x, e) => x + e.mortality, 0), 0);
  const ages = active.map((f) => Math.max(1, flockDayNumber(f.startDate)));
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
    const day = Math.max(1, flockDayNumber(f.startDate));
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
          <h1 className="page-title">{user ? `Welcome, ${user.name.split(' ')[0]}` : 'Farm Overview'}</h1>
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
                        <td className="num">{kg(a.avgWeight)}</td>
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

// ---------------------------------------------------------------------------
// Public landing — rendered only for signed-out visitors. No farm data queried.
// ---------------------------------------------------------------------------
function Landing() {
  const features = [
    { icon: <IcCamera />, title: 'AI Weight Scan', text: 'Point your phone at the flock — the AI counts birds, estimates average weight and uniformity, and compares growth against Cobb 430Y / Ross 308 standards day by day.' },
    { icon: <IcHealth />, title: 'Poop Scan', text: 'A litter photo screens for coccidiosis, salmonella and Newcastle signs early — with severity grading and clear next-step advice, not just a scary label.' },
    { icon: <IcMicro />, title: 'Audio Health', text: 'A 20-second shed recording flags respiratory stress from flock vocalizations — before mortality shows up in your daily counts.' },
    { icon: <IcEgg />, title: 'Daily Playbook', text: "Today's targets, feed-phase changeovers, vaccination due-lists and deviation alerts for every flock — one screen your supervisor actually follows." },
    { icon: <IcCalc />, title: 'FCR & Cost Analytics', text: 'Feed conversion, cost per kg live weight and batch P&L — flexible to your own feed phases and prices, so margins are never a surprise at sale day.' },
    { icon: <IcUsers />, title: 'Team, Roles & Reports', text: 'Owner, manager and worker roles with a full audit trail, plus one-tap PDF reports for buyers, vets, banks and integrators.' },
  ];
  const stats = [
    { v: '6', l: 'Management modules' },
    { v: '3', l: 'AI health scanners' },
    { v: '2', l: 'Breed standards built in' },
    { v: '100%', l: 'Free during beta' },
  ];
  const steps = [
    { title: 'Register your farm', text: 'Create a free account — you become the Farm Admin. Add sheds and flocks with breed, start date and chick count in a couple of minutes.' },
    { title: 'Log & scan daily', text: 'Mortality, feed and water take 30 seconds. Point the camera for a weight scan; litter and audio clips screen flock health automatically.' },
    { title: 'Act on data, not instinct', text: 'Growth vs breed standard, FCR, welfare scores and alerts show exactly which flock needs attention today — and what it will cost at sale.' },
  ];
  return (
    <div className="landing">
      <section className="lp-hero">
        <div className="lp-hero-inner">
          <div>
            <span className="lp-badge">Built for Indian poultry farms · Free during beta</span>
            <h1>Run every batch on <em>data</em>, not guesswork</h1>
            <p className="lp-sub">
              EPoultry turns your phone into the flock&apos;s control room — AI weight scans, disease screening,
              daily playbooks and cost analytics, made for the way poultry farmers actually work.
            </p>
            <div className="lp-cta">
              <Link className="btn lp-btn-white" href="/register">Create your free farm</Link>
              <Link className="btn lp-btn-ghost" href="/login">Sign in</Link>
            </div>
            <div className="lp-trust">No credit card needed · Works on any phone camera · Cobb 430Y &amp; Ross 308 standards built in</div>
          </div>
          <div>
            <div className="lp-mock">
              <div className="lp-mock-top"><IcBird /> Green Valley Poultry <span className="lp-mock-chip">Flock B-12 · Day 24</span></div>
              <div className="lp-mock-stats">
                <div><b>4,180</b><span>birds alive</span></div>
                <div><b>1.12 kg</b><span>avg weight</span></div>
                <div><b>96%</b><span>uniformity</span></div>
              </div>
              <div className="lp-mock-bars">
                <i style={{ height: '30%' }} className="dim" /><i style={{ height: '38%' }} className="dim" /><i style={{ height: '46%' }} className="dim" />
                <i style={{ height: '55%' }} className="dim" /><i style={{ height: '66%' }} className="dim" /><i style={{ height: '80%' }} className="dim" />
                <i style={{ height: '96%' }} />
              </div>
              <div className="lp-mock-alert"><IcAlert /> Vaccine due tomorrow — IB booster (Flock B-12)</div>
            </div>
            <div className="lp-mock-cap">DASHBOARD PREVIEW — EPOULTRY WEB APP</div>
          </div>
        </div>
      </section>

      <section className="lp-stats">
        {stats.map((s) => (
          <div key={s.l}><b>{s.v}</b><span>{s.l}</span></div>
        ))}
      </section>

      <section className="lp-sec">
        <span className="lp-eyebrow">Everything a broiler farm needs</span>
        <h2 className="lp-h2">Six modules, one control room</h2>
        <p className="lp-lede">
          Each module works alone, but they are built to work together — a weight scan feeds the growth chart,
          the growth chart feeds FCR, and FCR decides your profit.
        </p>
        <div className="lp-grid">
          {features.map((f) => (
            <div key={f.title} className="lp-card">
              <span className="lp-ic">{f.icon}</span>
              <b className="ft">{f.title}</b>
              <p>{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-sec">
        <span className="lp-eyebrow">How it works</span>
        <h2 className="lp-h2">From signup to your first growth chart in one evening</h2>
        <div className="lp-steps">
          {steps.map((s) => (
            <div key={s.title} className="lp-step"><b>{s.title}</b><p>{s.text}</p></div>
          ))}
        </div>
      </section>

      <section className="lp-cta-band">
        <h2>Start your first flock in minutes</h2>
        <p>Free during beta — no credit card, no setup fee. Register today and run your very next batch on EPoultry.</p>
        <div className="lp-cta" style={{ justifyContent: 'center' }}>
          <Link className="btn lp-btn-white" href="/register">Create your free farm</Link>
          <Link className="btn lp-btn-ghost" href="/pricing">See plans</Link>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div style={{ maxWidth: 340 }}>
            <div className="lp-fbrand"><IcBird /> EPoultry</div>
            <p style={{ fontSize: 12, lineHeight: 1.7, marginTop: 8 }}>
              Built for Indian poultry farmers — broiler contract farming, layer operations and desi flocks.
              AI scanning, daily playbooks and cost analytics on any phone.
            </p>
          </div>
          <div>
            <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(255,255,255,.5)', marginBottom: 8 }}>Product</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <Link href="/">Dashboard tour</Link>
              <Link href="/pricing">Plans &amp; pricing</Link>
              <Link href="/register">Create a farm</Link>
            </div>
          </div>
          <div>
            <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(255,255,255,.5)', marginBottom: 8 }}>Account</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <Link href="/login">Sign in</Link>
              <Link href="/reset">Reset password</Link>
              <Link href="/register">Register free</Link>
            </div>
          </div>
        </div>
        <div className="lp-legal">© 2026 EPoultry — AI poultry farm management. Free during beta; paid plans launch with the public release.</div>
      </footer>
    </div>
  );
}
