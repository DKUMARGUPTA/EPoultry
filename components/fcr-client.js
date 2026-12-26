'use client';

import { useState } from 'react';
import { getExpectedWeight, breedName } from '@/lib/growth';

const fmt = (n, d = 0) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d }));

// Client-side re-implementation of the small standard-FCR anchor table (same as lib/performance.js)
const FCR_ANCHORS = {
  Cobb430Y: { 0: 0, 7: 0.8, 14: 0.95, 21: 1.2, 28: 1.38, 35: 1.51, 42: 1.62, 49: 1.72, 56: 1.85 },
  Ross308: { 0: 0, 7: 0.8, 14: 0.96, 21: 1.22, 28: 1.4, 35: 1.54, 42: 1.65, 49: 1.75, 56: 1.88 },
};
function standardFCR(breed, day) {
  const anchors = FCR_ANCHORS[breed] || FCR_ANCHORS.Cobb430Y;
  const days = Object.keys(anchors).map(Number).sort((a, b) => a - b);
  const d = Math.max(0, Math.min(day, days[days.length - 1]));
  for (let i = 0; i < days.length - 1; i++) {
    const a = days[i], b = days[i + 1];
    if (d >= a && d <= b) {
      const t = b === a ? 0 : (d - a) / (b - a);
      return Math.round((anchors[a] + t * (anchors[b] - anchors[a])) * 100) / 100;
    }
  }
  return anchors[days[days.length - 1]];
}
function expectedFeedPerBird(breed, fromDay, toDay) {
  let total = 0;
  for (let d = Math.max(1, fromDay); d <= toDay; d++) {
    const gain = Math.max(0, getExpectedWeight(breed, d).mixed - getExpectedWeight(breed, d - 1).mixed);
    total += gain * 1.55 + 0.01;
  }
  return total;
}
function epefScore(livabilityPct, avgKg, ageDays, fcr) {
  if (!livabilityPct || !avgKg || !ageDays || !fcr || fcr <= 0) return null;
  return Math.round(((livabilityPct * avgKg) / (ageDays * fcr)) * 100 * 10) / 10;
}
function epefGrade(v) {
  if (v == null) return { label: '—', cls: 'grey' };
  if (v >= 400) return { label: 'Excellent', cls: 'green' };
  if (v >= 350) return { label: 'Good', cls: 'blue' };
  if (v >= 300) return { label: 'Average', cls: 'amber' };
  return { label: 'Needs attention', cls: 'red' };
}

export default function FcrClient({ flocks }) {
  const [sel, setSel] = useState('');
  const [inr, setInr] = useState({
    chicks: 5000, mortality: 100, age: 25, breed: 'Cobb430Y',
    feedKg: 6250, feedPrice: 34, chickPrice: 38,
    medCost: 12000, otherCost: 8000, laborCost: 0,
    saleWeight: null, salePrice: 92, waterL: 0,
    targetKg: 2.2,
  });
  const [out, setOut] = useState(null);
  const trend = sel ? flocks.find((f) => String(f.id) === String(sel))?.trend || [] : [];

  function applyFlock(id) {
    setSel(id);
    const f = flocks.find((x) => String(x.id) === String(id));
    if (!f) return;
    setInr((prev) => ({
      ...prev,
      chicks: f.chickCount, mortality: f.dead, age: f.day, breed: f.breed,
      feedKg: Math.round(f.feed), feedPrice: prev.feedPrice || 34, chickPrice: f.chickCost || 38,
      medCost: prev.medCost, otherCost: prev.otherCost, laborCost: prev.laborCost,
      saleWeight: f.latestWeight || null, salePrice: prev.salePrice, waterL: Math.round(f.water || 0),
    }));
  }

  function calc() {
    const alive = Math.max(1, inr.chicks - inr.mortality);
    const livabilityPct = (alive / Math.max(1, inr.chicks)) * 100;
    const expectedNow = getExpectedWeight(inr.breed, Math.max(1, inr.age)).mixed;
    const avgW = inr.saleWeight && inr.saleWeight > 0 ? Number(inr.saleWeight) : expectedNow;
    const liveW = alive * avgW;
    const fcr = liveW > 0 && inr.feedKg > 0 ? inr.feedKg / liveW : null;
    const stdFcr = standardFCR(inr.breed, inr.age);
    const stdFeedPerBird = expectedFeedPerBird(inr.breed, 1, inr.age);
    const feedPerBird = alive > 0 ? inr.feedKg / alive : null;
    const epef = epefScore(livabilityPct, avgW, inr.age, fcr || stdFcr);
    const chickCost = inr.chicks * inr.chickPrice;
    const feedCost = inr.feedKg * inr.feedPrice;
    const totalCost = chickCost + feedCost + (Number(inr.medCost) || 0) + (Number(inr.otherCost) || 0) + (Number(inr.laborCost) || 0);
    const costPerBird = alive > 0 ? totalCost / alive : 0;
    const costPerKg = liveW > 0 ? totalCost / liveW : 0;
    const revenue = liveW * inr.salePrice;
    const profit = revenue - totalCost;
    const margin = totalCost > 0 ? (profit / totalCost) * 100 : 0;
    const breakeven = liveW > 0 ? totalCost / liveW : 0;
    const costSplit = { chick: chickCost, feed: feedCost, med: Number(inr.medCost) || 0, other: (Number(inr.otherCost) || 0) + (Number(inr.laborCost) || 0) };
    const wfr = inr.waterL > 0 && inr.feedKg > 0 ? inr.waterL / inr.feedKg : null;

    // Harvest projection: days to reach target weight, remaining feed & profit
    const targetKg = Number(inr.targetKg) || 2.2;
    let targetDay = null;
    for (let d = Math.max(1, inr.age); d <= 70; d++) {
      if (getExpectedWeight(inr.breed, d).mixed >= targetKg) { targetDay = d; break; }
    }
    let proj = null;
    if (targetDay) {
      const remFeedPerBird = expectedFeedPerBird(inr.breed, inr.age + 1, targetDay);
      const remFeedKg = Math.round(remFeedPerBird * alive);
      const remFeedCost = Math.round(remFeedKg * inr.feedPrice);
      const projLiveKg = alive * targetKg;
      const projRevenue = Math.round(projLiveKg * inr.salePrice);
      const projCost = Math.round(totalCost + remFeedCost);
      proj = {
        targetDay, daysLeft: Math.max(0, targetDay - inr.age),
        remFeedKg, remFeedCost,
        projLiveKg: Math.round(projLiveKg * 10) / 10,
        projRevenue, projCost,
        projProfit: projRevenue - projCost,
        projBreakeven: projLiveKg > 0 ? Math.round((projCost / projLiveKg) * 10) / 10 : null,
        per1000Profit: alive > 0 ? Math.round(((projRevenue - projCost) / alive) * 1000) : null,
      };
    }

    setOut({ alive, livabilityPct, avgW, expectedNow, liveW, fcr, stdFcr, stdFeedPerBird, feedPerBird, epef, chickCost, feedCost, totalCost, costPerBird, costPerKg, revenue, profit, margin, breakeven, costSplit, wfr, proj });
  }

  const set = (k) => (e) => setInr({ ...inr, [k]: e.target.value });
  const epefG = epefGrade(out?.epef);
  const fcrDelta = out?.fcr != null ? out.fcr - out.stdFcr : null;
  const maxTrend = Math.max(...trend.map((t) => t.feedPerBird), 0.01);

  return (
    <>
      <div className="card">
        <h3>Source of numbers</h3>
        <div className="row">
          <div className="field" style={{ flex: 2 }}>
            <label>Prefill from flock</label>
            <select value={sel} onChange={(e) => applyFlock(e.target.value)}>
              <option value="">— manual entry —</option>
              {flocks.map((f) => (
                <option key={f.id} value={f.id}>{f.code} · {breedName(f.breed)} · Day {f.day} · {f.alive} alive</option>
              ))}
            </select>
          </div>
        </div>
        {sel && <p className="muted mt8">Prefilled from the database — adjust costs and prices, then press Calculate.</p>}
      </div>

      <div className="card">
        <h3>Flock &amp; Consumption</h3>
        <div className="row">
          <div className="field"><label>Chicks placed</label><input type="number" value={inr.chicks} onChange={set('chicks')} /></div>
          <div className="field"><label>Mortality to date</label><input type="number" value={inr.mortality} onChange={set('mortality')} /></div>
          <div className="field"><label>Age (days)</label><input type="number" value={inr.age} onChange={set('age')} /></div>
          <div className="field">
            <label>Breed</label>
            <select value={inr.breed} onChange={set('breed')}>
              <option value="Cobb430Y">Cobb 430 Y</option>
              <option value="Ross308">Ross 308</option>
            </select>
          </div>
          <div className="field"><label>Total feed used (kg)</label><input type="number" value={inr.feedKg} onChange={set('feedKg')} /></div>
          <div className="field"><label>Water used (L, optional)</label><input type="number" value={inr.waterL} onChange={set('waterL')} /></div>
        </div>
      </div>

      <div className="card">
        <h3>Costs &amp; Market Price (₹)</h3>
        <div className="row">
          <div className="field"><label>Chick price ₹/bird</label><input type="number" value={inr.chickPrice} onChange={set('chickPrice')} /></div>
          <div className="field"><label>Feed price ₹/kg</label><input type="number" value={inr.feedPrice} onChange={set('feedPrice')} /></div>
          <div className="field"><label>Medicine + vaccine ₹</label><input type="number" value={inr.medCost} onChange={set('medCost')} /></div>
          <div className="field"><label>Litter, power, other ₹</label><input type="number" value={inr.otherCost} onChange={set('otherCost')} /></div>
          <div className="field"><label>Labour ₹</label><input type="number" value={inr.laborCost} onChange={set('laborCost')} /></div>
          <div className="field"><label>Expected sale weight kg/bird</label><input type="number" step="0.01" value={inr.saleWeight ?? ''} onChange={set('saleWeight')} placeholder={String(getExpectedWeight(inr.breed, Math.max(1, inr.age)).mixed)} /></div>
          <div className="field"><label>Live price ₹/kg</label><input type="number" value={inr.salePrice} onChange={set('salePrice')} /></div>
          <div className="field"><label>Harvest target kg/bird</label><input type="number" step="0.05" value={inr.targetKg} onChange={set('targetKg')} /></div>
        </div>
        <button className="btn b-blue mt12" onClick={calc}>Calculate FCR, EPEF &amp; Profit</button>
      </div>

      {out && (
        <>
          <div className="stats">
            <div className="stat"><div className="v">{out.fcr ? out.fcr.toFixed(2) : '—'}</div><div className="l">FCR (live)</div></div>
            <div className="stat grey"><div className="v">{out.stdFcr.toFixed(2)}</div><div className="l">Standard FCR · D{inr.age}</div></div>
            <div className={`stat ${fcrDelta != null && fcrDelta <= 0.03 ? 'good' : fcrDelta != null && fcrDelta > 0.12 ? 'bad' : 'warn'}`}>
              <div className="v">{fcrDelta != null ? (fcrDelta > 0 ? '+' : '') + fcrDelta.toFixed(2) : '—'}</div><div className="l">vs Standard</div>
            </div>
            <div className="stat"><div className="v">{out.epef ?? '—'}</div><div className="l">EPEF ({epefG.label})</div></div>
            <div className="stat"><div className="v">{out.livabilityPct.toFixed(1)}%</div><div className="l">Livability</div></div>
            <div className="stat grey"><div className="v">{fmt(out.liveW)}</div><div className="l">Total Live kg</div></div>
            <div className="stat warn"><div className="v">₹{out.breakeven.toFixed(1)}</div><div className="l">Breakeven ₹/kg</div></div>
            <div className={`stat ${out.profit >= 0 ? 'good' : 'bad'}`}><div className="v">₹{fmt(out.profit)}</div><div className="l">Projected Profit</div></div>
          </div>

          <div className="grid2">
            <div className="card">
              <h3>Cost Breakdown</h3>
              <div className="tblwrap">
                <table className="tbl">
                  <thead><tr><th>Item</th><th>Amount</th><th>Share</th></tr></thead>
                  <tbody>
                    {[
                      ['Chicks', out.costSplit.chick],
                      ['Feed', out.costSplit.feed],
                      ['Medicine & vaccines', out.costSplit.med],
                      ['Other + labour', out.costSplit.other],
                    ].map(([label, v]) => (
                      <tr key={label}>
                        <td>{label}</td>
                        <td className="num">₹{fmt(v)}</td>
                        <td>
                          <div className="bar" style={{ width: 140 }}><div style={{ width: `${out.totalCost ? (v / out.totalCost) * 100 : 0}%` }} /></div>
                          <span className="muted" style={{ fontSize: 10 }}>{out.totalCost ? ((v / out.totalCost) * 100).toFixed(0) : 0}%</span>
                        </td>
                      </tr>
                    ))}
                    <tr style={{ fontWeight: 700 }}><td>Total</td><td className="num">₹{fmt(out.totalCost)}</td><td className="muted">₹{out.costPerBird.toFixed(1)}/bird · ₹{out.costPerKg.toFixed(1)}/kg live</td></tr>
                    <tr style={{ fontWeight: 700, background: out.profit >= 0 ? '#e6f4ea' : '#fce8e6' }}>
                      <td>{out.profit >= 0 ? 'Projected profit' : 'Projected loss'}</td>
                      <td className="num">₹{fmt(out.profit)}</td>
                      <td className="muted">Revenue ₹{fmt(out.revenue)} @ ₹{inr.salePrice}/kg · margin {out.margin.toFixed(1)}%</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {out.proj && (
              <div className="card">
                <h3>Harvest Projection — target {Number(inr.targetKg).toFixed(2)} kg</h3>
                <div className="tblwrap">
                  <table className="tbl">
                    <tbody>
                      <tr><td><b>Expected harvest</b></td><td className="num"><b>Day {out.proj.targetDay}</b> ({out.proj.daysLeft} more days)</td></tr>
                      <tr><td>Additional feed needed</td><td className="num">{fmt(out.proj.remFeedKg)} kg (₹{fmt(out.proj.remFeedCost)})</td></tr>
                      <tr><td>Projected live output</td><td className="num">{fmt(out.proj.projLiveKg)} kg</td></tr>
                      <tr><td>Projected revenue</td><td className="num">₹{fmt(out.proj.projRevenue)}</td></tr>
                      <tr><td>Projected total cost</td><td className="num">₹{fmt(out.proj.projCost)}</td></tr>
                      <tr style={{ fontWeight: 700, background: out.proj.projProfit >= 0 ? '#e6f4ea' : '#fce8e6' }}>
                        <td>Projected profit at harvest</td>
                        <td className="num">₹{fmt(out.proj.projProfit)} · ₹{out.proj.projBreakeven}/kg breakeven</td>
                      </tr>
                      <tr><td className="muted">Profit per 1,000 birds</td><td className="num muted">₹{fmt(out.proj.per1000Profit)}</td></tr>
                    </tbody>
                  </table>
                </div>
                <p className="muted mt8">Projection assumes current livability holds and the breed curve is met. Rains, heat waves and disease change everything — recheck weekly.</p>
              </div>
            )}
          </div>

          <div className="card">
            <h3>Consumption &amp; Efficiency Notes</h3>
            <div className="row">
              <div className="stat" style={{ flex: 1 }}><div className="v">{out.feedPerBird ? out.feedPerBird.toFixed(2) : '—'} kg</div><div className="l">Feed / bird (actual)</div></div>
              <div className="stat grey" style={{ flex: 1 }}><div className="v">{out.stdFeedPerBird.toFixed(2)} kg</div><div className="l">Feed / bird (standard)</div></div>
              <div className="stat" style={{ flex: 1 }}><div className="v">{out.wfr ? out.wfr.toFixed(2) : '—'}</div><div className="l">Water : Feed ratio</div></div>
              <div className="stat grey" style={{ flex: 1 }}><div className="v">{fmt(out.alive)}</div><div className="l">Birds alive</div></div>
            </div>
            {trend.length > 2 && (
              <>
                <div className="muted mt8" style={{ fontWeight: 700 }}>Feed per bird — last {trend.length} days (kg/day)</div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 70, marginTop: 8 }}>
                  {trend.map((t) => (
                    <div key={t.day} style={{ flex: 1, textAlign: 'center' }} title={`Day ${t.day}: ${t.feedPerBird} kg/bird · mortality ${t.mortality}`}>
                      <div style={{ height: `${Math.max(4, (t.feedPerBird / maxTrend) * 56)}px`, background: 'var(--primary)', borderRadius: 3, opacity: 0.85 }} />
                      <div style={{ fontSize: 8, color: '#5f6368', marginTop: 3 }}>{t.day}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
            <p className="muted mt8">
              <b>How to read:</b> FCR = total feed ÷ total live weight (Indian broiler benchmark 1.55-1.75 by 5-6 weeks).
              EPEF = livability% × avg kg ÷ (age × FCR) × 100 — above 400 is excellent, below 300 needs attention.
              {out.wfr ? ` Water:feed ${out.wfr.toFixed(2)} (healthy 1.8-2.0; sudden spikes often signal heat stress or disease).` : ' Add water records to see the water:feed ratio.'}
            </p>
          </div>
        </>
      )}
    </>
  );
}
