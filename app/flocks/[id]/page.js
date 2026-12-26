import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getExpectedWeight, breedName } from '@/lib/growth';
import { computeWelfareScore } from '@/lib/welfare';
import { computeFlockPerformance, projectHarvest, idealTemp } from '@/lib/performance';
import { LineChart, SectionCard, StatusChip, RiskChip, Empty, Gauge } from '@/components/charts';
import { EntryForm, DeleteEntry, VaccineToggle, FlockActions } from '@/components/flock-detail';
import { ExportCsv } from '@/components/export-tools';
import { num, kg, pct, fmtDate, flockDayNumber } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Today's expected feed per bird (kg): daily gain × 1.55 FCR factor + maintenance. */
function expectedFeedPerBirdToday(breed, day) {
  const gain = Math.max(0, getExpectedWeight(breed, day).mixed - getExpectedWeight(breed, Math.max(0, day - 1)).mixed);
  return gain * 1.55 + 0.01;
}

export default async function FlockDetail({ params }) {
  const { id } = await params;
  const flock = await db.flock.findUnique({
    where: { id: parseInt(id) },
    include: {
      shed: true,
      entries: { orderBy: { dayNumber: 'desc' } },
      analyses: { orderBy: { createdAt: 'desc' }, take: 10 },
      vaccines: { orderBy: { dayNumber: 'asc' } },
    },
  });
  if (!flock) notFound();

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

        <SectionCard title="Vaccination Program" right={<span className="muted">{vaccineDone}/{flock.vaccines.length} done</span>}>
          {flock.vaccines.length === 0 ? <Empty>No vaccine tasks — use “Regenerate Vaccines”.</Empty> : (
            <div className="tblwrap">
              <table className="tbl">
                <thead><tr><th>Day</th><th>Vaccine</th><th>Method</th><th>Due</th><th>Status</th><th className="no-print">Action</th></tr></thead>
                <tbody>
                  {flock.vaccines.map((v) => (
                    <tr key={v.id} style={overdue(v) ? { background: '#fce8e6' } : undefined}>
                      <td className="num">{v.dayNumber}</td>
                      <td>{v.vaccine}{v.notes && <div className="muted" style={{ fontSize: 10 }}>{v.notes}</div>}</td>
                      <td className="muted">{v.method}</td>
                      <td className="num" style={{ color: overdue(v) ? '#d93025' : undefined }}>{fmtDate(v.dueDate)}</td>
                      <td><StatusChip status={v.status} /></td>
                      <td className="no-print"><VaccineToggle task={v} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted mt8">Template is editable guidance — always follow your veterinarian&apos;s program.</p>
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
