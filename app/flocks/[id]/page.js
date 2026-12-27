import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getExpectedWeight, breedName } from '@/lib/growth';
import { computeWelfareScore } from '@/lib/welfare';
import { computeFlockPerformance, projectHarvest, idealTemp, expectedFeedPerBirdOnDay, expectedFeedPerBird } from '@/lib/performance';
import { buildBatchAdvisory } from '@/lib/advisor';
import { phaseRows, practiceNotes } from '@/lib/feed';
import { LineChart, SectionCard, StatusChip, RiskChip, Empty, Gauge } from '@/components/charts';
import { EntryForm, DeleteEntry, FlockActions } from '@/components/flock-detail';
import { FeedProgramEditor } from '@/components/feed-program';
import { VaccineProgramBar, AddVaccineForm, VaccineRowActions } from '@/components/vaccine-program';
import { ExportCsv } from '@/components/export-tools';
import { num, kg, pct, fmtDate, flockDayNumber } from '@/lib/format';
import { redirect } from 'next/navigation';
import { getSessionUser, canAccessFarm } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Today's expected feed per bird (kg) — shared age-based performance model. */
function expectedFeedPerBirdToday(breed, day) {
  return expectedFeedPerBirdOnDay(breed, day);
}

const LEVEL_STYLE = {
  bad: { bg: '#fce8e6', border: '#d93025', chip: 'red' },
  warn: { bg: '#fef7e0', border: '#f29900', chip: 'amber' },
  info: { bg: '#e8f0fe', border: '#1a73e8', chip: 'blue' },
  ok: { bg: '#e6f4ea', border: '#137333', chip: 'green' },
};

function ActionRow({ a }) {
  const st = LEVEL_STYLE[a.level] || LEVEL_STYLE.info;
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 10px', borderRadius: 8, background: st.bg, borderLeft: `3px solid ${st.border}`, marginBottom: 6 }}>
      <span className={`chip ${st.chip}`} style={{ marginTop: 1 }}>{a.tag}</span>
      <span style={{ fontSize: 12.5, flex: 1 }}>{a.text}</span>
    </div>
  );
}

export default async function FlockDetail({ params }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { id } = await params;
  const flock = await db.flock.findUnique({
    where: { id: parseInt(id) },
    include: {
      shed: true,
      entries: { orderBy: { dayNumber: 'desc' } },
      analyses: { orderBy: { createdAt: 'desc' }, take: 10 },
      vaccines: { orderBy: { dayNumber: 'asc' } },
      feedPhases: { orderBy: { startDay: 'asc' } },
    },
  });
  if (!flock || !canAccessFarm(user, flock.farmId)) notFound(); // audit DB-01: opaque 404 for foreign flocks

  const entriesAsc = [...flock.entries].reverse();
  const dead = flock.entries.reduce((a, e) => a + e.mortality, 0);
  const alive = Math.max(0, flock.chickCount - dead);
  const feed = flock.entries.reduce((a, e) => a + (e.feedKg || 0), 0);
  const water = flock.entries.reduce((a, e) => a + (e.waterL || 0), 0);
  const day = flockDayNumber(flock.startDate);
  const latest = entriesAsc.filter((e) => e.avgWeight).slice(-1)[0];
  const expected = getExpectedWeight(flock.breed, day);
  const liveWeight = latest ? latest.avgWeight * alive : 0;
  const fcr = liveWeight > 0 ? feed / liveWeight : null;
  const a0 = flock.analyses[0];

  const series = [
    { name: 'Actual (sample avg)', color: '#1a73e8', dots: true, points: entriesAsc.filter((e) => e.avgWeight).map((e) => ({ x: e.dayNumber, y: e.avgWeight })) },
    { name: 'Male standard', color: '#5f6368', dash: 'dot', thin: true, points: Array.from({ length: day + 4 }, (_, d) => ({ x: d, y: getExpectedWeight(flock.breed, d).male })) },
    { name: 'Female standard', color: '#f29900', dash: true, thin: true, points: Array.from({ length: day + 4 }, (_, d) => ({ x: d, y: getExpectedWeight(flock.breed, d).female })) },
    { name: 'Mixed standard', color: '#34a853', dash: true, thin: true, points: Array.from({ length: day + 4 }, (_, d) => ({ x: d, y: getExpectedWeight(flock.breed, d).mixed })) },
  ];
  const actualSeries = series[0];
  const growthSeries = actualSeries.points.length ? series : series.slice(1);

  const now = Date.now();
  const overdue = (v) => v.status === 'PENDING' && new Date(v.dueDate).getTime() < now;
  const vaccineDone = flock.vaccines.filter((v) => v.status === 'DONE').length;
  const [fecalScans, audioScans] = await Promise.all([
    db.diseaseScan.findMany({ where: { flockId: flock.id }, orderBy: { createdAt: 'desc' }, take: 5 }),
    db.audioScan.findMany({ where: { flockId: flock.id }, orderBy: { createdAt: 'desc' }, take: 5 }),
  ]);
  const welfare = computeWelfareScore({ flock, entries: flock.entries, vaccines: flock.vaccines, scans: fecalScans, audio: audioScans });

  // Count verification: latest photo-scan count vs recorded alive birds
  const countCheck = a0 && a0.birdCount > 0
    ? {
        scanned: a0.birdCount,
        alive,
        diff: a0.birdCount - alive,
        diffPct: alive ? Math.abs(((a0.birdCount - alive) / alive) * 100).toFixed(1) : '—',
        note: null,
      }
    : null;
  if (countCheck && Math.abs(countCheck.diff) > Math.max(8, alive * 0.1)) {
    countCheck.note = countCheck.diff > 0
      ? 'Photo sample shows more birds than the record — some mortality entries may be missing, or the scan zone included neighbouring birds.'
      : 'Photo sample shows notably fewer birds — check for hidden corners, removed birds not logged, or a partial view of the house.';
  }

  // Performance snapshot + harvest projection (standard economics)
  const perf = computeFlockPerformance({ flock, entries: flock.entries });
  const chickInvestment = flock.chickCount * flock.chickCost;
  const feedPriceEst = 34;
  const costSoFarEst = Math.round(chickInvestment + feed * feedPriceEst);
  const harvest = projectHarvest({
    breed: flock.breed, startDate: flock.startDate, chickCount: flock.chickCount,
    dead, alive, feedSoFarKg: feed, costSoFar: costSoFarEst,
    targetKg: 2.2, salePrice: 92, feedPrice: feedPriceEst,
  });
  const todayTargets = {
    feedTotal: perf ? Math.round((expectedFeedPerBirdToday(flock.breed, day) * (perf.alive || 1)) / 10) * 10 : null,
    waterTotal: perf && perf.feedPerBird != null ? Math.round(((expectedFeedPerBirdToday(flock.breed, day) * 1.9) * (perf.alive || 1)) / 10) * 10 : null,
    temp: idealTemp(day),
    expectedKg: expected.mixed,
  };

  // ---------------- Running Batch Advisor ----------------
  const adv = buildBatchAdvisory({ flock, entries: flock.entries, vaccines: flock.vaccines });

  // ---------------- Feed program (planned vs actual per phase) ----------------
  const hasPhases = flock.feedPhases.length > 0;
  const pNotes = hasPhases ? practiceNotes(flock.feedPhases, flock.breed) : [];
  const phaseStats = phaseRows(flock.feedPhases, flock.breed).map((r) => {
    const to = r.endDay ?? Math.max(day, r.startDay);
    const inWindow = entriesAsc.filter((e) => e.dayNumber >= r.startDay && e.dayNumber <= to);
    const actual = inWindow.reduce((a, e) => a + (e.feedKg || 0), 0);
    const started = r.startDay <= day;
    const actualPerBird = started && alive > 0 ? actual / alive : null;
    // For phases still running, compare against expected intake TO DATE (not the full window)
    const effTo = Math.min(to, day);
    const expectedToDate = started ? expectedFeedPerBird(flock.breed, r.startDay, effTo) : null;
    const dev = started && actualPerBird != null && expectedToDate > 0
      ? ((actualPerBird - expectedToDate) / expectedToDate) * 100
      : null;
    return { ...r, actualKg: started ? actual : null, actualPerBird, expectedToDate, dev, isCurrent: r.startDay <= day && (r.endDay == null || day <= r.endDay) };
  });

  const modeLabel = { TEMPLATE: 'Standard template', CUSTOM: 'Custom program', NONE: 'No vaccination — biosecurity only' }[flock.vaccinationMode] || flock.vaccinationMode;

  return (
    <>
      <div className="flex-between">
        <div>
          <div className="page-title">
            {flock.code}
            <StatusChip status={flock.status} />
            <span className="chip blue">{breedName(flock.breed)}</span>
          </div>
          <div className="page-sub">
            {flock.shed ? `Shed: ${flock.shed.name} · ` : ''}Placed {fmtDate(flock.startDate)} · <b>Day {day}</b> today · expected avg <b>{expected.mixed} kg</b>{expected.estimated ? ' (interpolated)' : ''}
          </div>
        </div>
        <div className="row">
          <ExportCsv filename={`${flock.code}-daily-log.csv`} rows={flock.entries.map((e) => ({ day: e.dayNumber, date: new Date(e.date).toISOString().slice(0, 10), mortality: e.mortality, feedKg: e.feedKg, waterL: e.waterL ?? '', avgKg: e.avgWeight ?? '', minKg: e.minWeight ?? '', maxKg: e.maxWeight ?? '', tempC: e.tempC ?? '' }))} label="Export CSV" />
          <Link className="btn b-teal sm no-print" href={`/reports?flockId=${flock.id}`}>Report</Link>
          <Link className="btn b-blue sm no-print" href={`/analyzer?flockId=${flock.id}&breed=${flock.breed}&age=${day}`}>Analyze Photo</Link>
          <FlockActions flockId={flock.id} status={flock.status} />
        </div>
      </div>

      {/* ---------- TODAY'S PLAYBOOK ---------- */}
      {adv && (
        <SectionCard
          title={`Day ${adv.day} Playbook — what to do today`}
          right={<span className="chip green">{num(adv.targets.alive)} alive · targets below</span>}
        >
          <div className="stats" style={{ marginTop: 0 }}>
            <div className="stat" style={{ gridColumn: 'span 2' }}>
              <div className="v" style={{ fontSize: 15 }}>{adv.phase ? adv.phase.feedType : 'No program'}</div>
              <div className="l">Current feed{adv.daysLeft != null ? ` · ${adv.daysLeft} day(s) left` : ' · till sale'}</div>
            </div>
            <div className="stat good"><div className="v">{adv.targets.expectedKg}</div><div className="l">Expected avg kg</div></div>
            <div className="stat"><div className="v">{num(adv.targets.feedTotalKg)} kg</div><div className="l">Feed target today</div></div>
            <div className="stat"><div className="v">{num(adv.targets.waterTotalL)} L</div><div className="l">Water target today</div></div>
            <div className="stat"><div className="v">{adv.targets.tempC}°C</div><div className="l">House temp target</div></div>
          </div>

          {adv.actions.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {adv.actions.map((a, i) => <ActionRow key={i} a={a} />)}
            </div>
          )}

          <div className="grid2" style={{ marginTop: 10, alignItems: 'start' }}>
            <details>
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Day {adv.day} management tips</summary>
              <ul className="muted" style={{ margin: '6px 0 0 18px', fontSize: 12.5, lineHeight: 1.6 }}>
                {adv.tips.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </details>
            <details>
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>Your program vs common practice ({flock.feedPhases.length} feed phases · {modeLabel})</summary>
              <ul className="muted" style={{ margin: '6px 0 0 18px', fontSize: 12.5, lineHeight: 1.6 }}>
                {adv.practice.map((p, i) => <li key={i} style={p.kind === 'warn' ? { color: '#b06000' } : undefined}>{p.text}</li>)}
              </ul>
            </details>
          </div>
        </SectionCard>
      )}

      <div className="stats">
        <div className="stat"><div className="v">{num(alive)}</div><div className="l">Birds Alive</div></div>
        <div className={`stat ${dead / flock.chickCount > 0.05 ? 'bad' : 'warn'}`}><div className="v">{num(dead)}</div><div className="l">Mortality ({pct((dead / flock.chickCount) * 100)})</div></div>
        <div className="stat"><div className="v">{latest ? latest.avgWeight : '—'}</div><div className="l">Latest Avg kg (D{latest?.dayNumber})</div></div>
        <div className="stat good"><div className="v">{kg(expected.mixed)}</div><div className="l">Expected Today</div></div>
        <div className="stat"><div className="v">{perf?.fcr != null ? perf.fcr.toFixed(2) : '—'}</div><div className="l">FCR (std {perf?.stdFcr?.toFixed(2)})</div></div>
        <div className="stat"><div className="v">{perf?.epef ?? '—'}</div><div className="l">EPEF Score</div></div>
        <div className="stat"><div className="v">{a0 ? a0.uniformity + '%' : '—'}</div><div className="l">Photo Uniformity</div></div>
        <div className="stat grey"><div className="v">{num(feed)}</div><div className="l">Feed Used (kg)</div></div>
        <div className="stat grey"><div className="v">{water ? num(water) + ' L' : '—'}</div><div className="l">Water Used</div></div>
      </div>

      {/* ---------- FEED PROGRAM ---------- */}
      <SectionCard title="Feed Program" right={<span className="muted">{hasPhases ? `${flock.feedPhases.length} phases · planned vs actual` : 'not set yet'}</span>}>
        {hasPhases ? (
          <>
            <div className="tblwrap">
              <table className="tbl">
                <thead><tr><th>Phase</th><th>Window</th><th>Expected /bird</th><th>Actual /bird</th><th>Deviation</th><th>Est. ₹/kg</th><th>Note</th></tr></thead>
                <tbody>
                  {phaseStats.map((r) => (
                    <tr key={r.id} style={r.isCurrent ? { background: '#e8f0fe' } : undefined}>
                      <td><b>{r.feedType}</b>{r.name && <span className="muted"> · {r.name}</span>}{r.isCurrent && <span className="chip blue" style={{ marginLeft: 6 }}>current</span>}</td>
                      <td className="num">{r.daysLabel}</td>
                      <td className="num">{r.expectedKgPerBird} kg{r.isCurrent && r.expectedToDate != null && <span className="muted" style={{ fontSize: 10 }}> ({r.expectedToDate.toFixed(2)} to date)</span>}</td>
                      <td className="num">{r.actualPerBird != null ? `${r.actualPerBird.toFixed(2)} kg` : '—'}</td>
                      <td className="num" style={{ color: r.dev == null ? undefined : r.dev > 10 ? '#d93025' : r.dev < -10 ? '#e37400' : '#137333' }}>
                        {r.dev != null ? `${r.dev > 0 ? '+' : ''}${r.dev.toFixed(0)}%` : '—'}
                      </td>
                      <td className="muted">₹{r.price}</td>
                      <td className="muted">{r.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted mt8">Actual per bird = total feed logged inside the phase window ÷ birds alive today (approximation while the batch runs). For phases still running, deviation is measured against the expected intake up to today — beyond ±10% deserves a feeder/wastage check.</p>
            <div style={{ marginTop: 8 }}>
              {pNotes.map((n, i) => <ActionRow key={i} a={{ level: n.kind === 'warn' ? 'warn' : n.kind === 'ok' ? 'ok' : 'info', tag: 'Practice note', text: n.text }} />)}
            </div>
          </>
        ) : (
          <Empty>No feed program set — pick a preset below (Pre-Starter 10 or 14 days, economy 3-phase, or fully custom).</Empty>
        )}
        <FeedProgramEditor flockId={flock.id} />
      </SectionCard>

      <SectionCard title="Growth Curve — actual vs breed standard" right={<span className="muted">curves interpolated between official anchors</span>}>
        <LineChart series={growthSeries} />
        {latest && latest.avgWeight && (
          <div className={latest.avgWeight >= expected.mixed * 0.95 ? 'successbox mt8' : 'warning mt8'}>
            Deviation from expected today: <b>{(((latest.avgWeight - expected.mixed) / expected.mixed) * 100).toFixed(1)}%</b>
            {latest.avgWeight < expected.mixed * 0.95 ? ' — review feed intake, temperature records and recent mortality pattern.' : ' — growth is on track.'}
          </div>
        )}
      </SectionCard>

      <div className="grid2">
        {welfare && (
          <SectionCard title="Flock Welfare Score" right={<span className={`chip ${welfare.grade === 'Excellent' || welfare.grade === 'Good' ? 'green' : welfare.grade === 'Watch' ? 'amber' : 'red'}`}>{welfare.grade}</span>}>
            <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
              <Gauge value={welfare.score} label={`${welfare.score}`} color={welfare.score >= 85 ? '#137333' : welfare.score >= 70 ? '#1a73e8' : welfare.score >= 50 ? '#e37400' : '#d93025'} size={104} />
              <div style={{ flex: 1, minWidth: 220 }}>
                {welfare.flags.slice(0, 4).map((f, i) => (
                  <div key={i} className="muted" style={{ marginBottom: 5, fontSize: 12 }}>{f}</div>
                ))}
              </div>
            </div>
          </SectionCard>
        )}
        {harvest && (
          <SectionCard title="Harvest Projection — 2.2 kg target" right={<span className="muted">standard ₹34/kg feed · ₹92/kg live</span>}>
            <div className="stats" style={{ marginTop: 0 }}>
              <div className="stat"><div className="v">Day {harvest.targetDay}</div><div className="l">Harvest ({harvest.daysToHarvest}d left)</div></div>
              <div className="stat"><div className="v">{num(harvest.projectedLiveKg)}</div><div className="l">Live kg Output</div></div>
              <div className="stat grey"><div className="v">{num(harvest.remainingFeedKg)}</div><div className="l">More Feed (kg)</div></div>
              <div className={`stat ${harvest.projectedProfit >= 0 ? 'good' : 'bad'}`}><div className="v">₹{num(harvest.projectedProfit)}</div><div className="l">Projected Profit</div></div>
            </div>
            <p className="muted mt8">
              Estimate: birds alive × target weight at ₹92/kg live, minus investment so far (chicks + feed at ₹34/kg) plus projected
              remaining feed. Set your actual market price in the <Link className="link" href="/fcr">FCR &amp; Cost engine</Link> for a precise number.
            </p>
          </SectionCard>
        )}
        {countCheck && (
          <SectionCard title="Count Verification (AI vs records)" right={<Link className="link" href={`/analyzer?flockId=${flock.id}&breed=${flock.breed}&age=${day}`}>Re-scan</Link>}>
            <div className="stats" style={{ marginTop: 0 }}>
              <div className="stat"><div className="v">{num(countCheck.scanned)}</div><div className="l">Photo Count</div></div>
              <div className="stat"><div className="v">{num(countCheck.alive)}</div><div className="l">Records Alive</div></div>
              <div className={`stat ${Math.abs(countCheck.diff) > Math.max(8, alive * 0.1) ? 'bad' : 'good'}`}><div className="v">{countCheck.diff > 0 ? '+' : ''}{countCheck.diff}</div><div className="l">Difference</div></div>
            </div>
            {countCheck.note
              ? <div className="warning mt8"><b>Check needed:</b> {countCheck.note}</div>
              : <div className="successbox mt8">Photo count matches the daily records within {(countCheck.diffPct)}% — inventory is clean.</div>}
            <p className="muted mt8">Based on the latest saved scan ({fmtDate(a0.createdAt)} · {a0.engine}). Wider coverage photos give more reliable verification.</p>
          </SectionCard>
        )}
      </div>

      <div className="grid2">
        <SectionCard title="Photo Analyses" right={<Link className="link" href={`/analyzer?flockId=${flock.id}&breed=${flock.breed}&age=${day}`}>+ New</Link>}>
          {flock.analyses.length === 0 ? <Empty>No photo analyses saved for this flock yet.</Empty> : (
            <div className="tblwrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Sample</th><th>Avg</th><th>Range</th><th>Uniformity</th><th>CV</th><th>Small</th><th>Risk</th><th>Engine</th></tr></thead>
                <tbody>
                  {flock.analyses.map((a) => (
                    <tr key={a.id}>
                      <td className="muted">{fmtDate(a.createdAt)}</td>
                      <td className="num">{a.birdCount}</td>
                      <td className="num">{a.avgWeight} kg</td>
                      <td className="num muted">{a.minWeight}–{a.maxWeight}</td>
                      <td className="num">{a.uniformity}%</td>
                      <td className="num">{a.cvPercent}%</td>
                      <td className="num">{a.smallCount}</td>
                      <td><RiskChip level={a.riskLevel} /></td>
                      <td><span className="chip grey">{a.engine}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Vaccination Program"
          right={<span className="muted">{flock.vaccinationMode === 'NONE' ? 'biosecurity only' : `${vaccineDone}/${flock.vaccines.length} done`}</span>}
        >
          <VaccineProgramBar flockId={flock.id} mode={flock.vaccinationMode} taskCount={flock.vaccines.length} />

          {flock.vaccinationMode === 'NONE' ? (
            <div className="note mt8">
              <b>Biosecurity-only batch.</b> Without vaccination, daily disinfection discipline is the flock&apos;s only protection —
              the playbook card above rotates one task per day (footbaths, water sanitation, perimeter, litter, visitor control).
              Watch for gasping, twisted necks, green droppings or sudden mortality spikes and call your vet immediately.
            </div>
          ) : flock.vaccines.length === 0 ? (
            <Empty>No vaccine tasks — pick a program above (full, minimal ND+IBD, or custom).</Empty>
          ) : (
            <>
              <div className="tblwrap mt8">
                <table className="tbl">
                  <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Due</th><th>Status</th><th className="no-print">Action</th></tr></thead>
                  <tbody>
                    {flock.vaccines.map((v) => (
                      <tr key={v.id} style={overdue(v) ? { background: '#fce8e6' } : undefined}>
                        <td className="num">{v.dayNumber}</td>
                        <td>
                          {v.vaccine}
                          {v.notes && <div className="muted" style={{ fontSize: 10 }}>{v.notes}</div>}
                          {v.status === 'SKIPPED' && (
                            <div style={{ fontSize: 10, color: '#e37400' }}>
                              Skipped{v.skippedReason ? ` — ${v.skippedReason}` : ' — no reason recorded'}
                            </div>
                          )}
                        </td>
                        <td className="muted">{v.method}</td>
                        <td className="num" style={{ color: overdue(v) ? '#d93025' : undefined }}>{fmtDate(v.dueDate)}</td>
                        <td><StatusChip status={v.status} /></td>
                        <td className="no-print"><VaccineRowActions task={v} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <AddVaccineForm flockId={flock.id} />
              <p className="muted mt8">Adding doses switches the flock to a custom program. Always confirm the final program with your veterinarian.</p>
            </>
          )}
        </SectionCard>
      </div>

      <SectionCard title="Add Daily Entry" right={<span className="muted">weight, feed, water, temperature</span>}>
        <div className="note mb0" style={{ marginBottom: 10 }}>
          <b>Day {day} targets:</b> feed ≈ <b>{num(todayTargets.feedTotal)} kg</b> total ({(expectedFeedPerBirdToday(flock.breed, day) * 1000).toFixed(0)} g/bird) ·
          water ≈ <b>{num(todayTargets.waterTotal)} L</b> · house temp ≈ <b>{todayTargets.temp}°C</b> · expected avg <b>{todayTargets.expectedKg} kg</b>
        </div>
        <EntryForm flockId={flock.id} startDate={flock.startDate} />
      </SectionCard>

      <SectionCard title="Daily Log" right={<span className="muted">{flock.entries.length} entries</span>}>
        {flock.entries.length === 0 ? <Empty>No entries yet — record the first day above.</Empty> : (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Day</th><th>Date</th><th>Mortality</th><th>Feed (kg)</th><th>Water (L)</th><th>Avg (kg)</th><th>Min–Max</th><th>Temp</th><th>Notes</th><th className="no-print"></th></tr></thead>
              <tbody>
                {flock.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="num"><b>{e.dayNumber}</b></td>
                    <td className="muted">{fmtDate(e.date)}</td>
                    <td className="num">{e.mortality || '—'}</td>
                    <td className="num">{e.feedKg || '—'}</td>
                    <td className="num">{e.waterL || '—'}</td>
                    <td className="num">{e.avgWeight ?? '—'}</td>
                    <td className="num muted">{e.minWeight ? `${e.minWeight}–${e.maxWeight}` : '—'}</td>
                    <td className="num muted">{e.tempC ?? '—'}</td>
                    <td className="muted">{e.notes || ''}</td>
                    <td className="no-print"><DeleteEntry id={e.id} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </>
  );
}
