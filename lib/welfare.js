// TaulCam v7 — flock welfare score (0-100) from daily records, vaccines, weights
// & AI health alerts. Signal blend: mortality trend, feed/water deviation, house
// temperature fit, overdue vaccinations, growth vs the breed standard, plus
// recent Poop Scan (disease) and Audio Scan (stress) findings.

import { getExpectedWeight } from '@/lib/growth';
import { expectedFeedPerBirdOnDay } from '@/lib/performance';

const IDEAL_TEMP = (day) => (day <= 3 ? 33.5 : day <= 7 ? 32 : day <= 14 ? 30 : day <= 21 ? 28 : day <= 28 ? 26.5 : 24.5);

export function computeWelfareScore({ flock, entries, vaccines, scans = [], audio = [], today = new Date() }) {
  const flags = [];
  if (!flock || !entries?.length) return null;

  const start = new Date(flock.startDate).setHours(0, 0, 0, 0);
  const dayOf = (d) => Math.max(1, Math.floor((new Date(d).setHours(0, 0, 0, 0) - start) / 86400000) + 1);
  const todayNum = dayOf(today);
  const sorted = [...entries].sort((a, b) => a.dayNumber - b.dayNumber);
  const totalMortality = sorted.reduce((a, e) => a + e.mortality, 0);
  const alive = Math.max(1, flock.chickCount - totalMortality);
  const W = (d) => getExpectedWeight(flock.breed, d).mixed;

  let score = 100;

  // 1) Cumulative mortality % (weight 25) — <3% great, >8% alarming
  const mortPct = (totalMortality / Math.max(1, flock.chickCount)) * 100;
  const mortPts = mortPct <= 3 ? 0 : mortPct >= 8 ? 25 : ((mortPct - 3) / 5) * 25;
  score -= mortPts;
  if (mortPct > 5) flags.push(`Cumulative mortality ${mortPct.toFixed(1)}% is above the 5% guardrail for day ${todayNum}.`);

  // 2) Last-7-day mortality acceleration (weight 20)
  const week = sorted.filter((e) => e.dayNumber > todayNum - 7);
  const weekMort = week.reduce((a, e) => a + e.mortality, 0);
  const weekRate = (weekMort / alive) * 100; // % of alive birds in 7d
  const weekPts = weekRate <= 0.7 ? 0 : weekRate >= 2.5 ? 20 : ((weekRate - 0.7) / 1.8) * 20;
  score -= weekPts;
  if (weekRate > 1.4) flags.push(`Mortality is accelerating — ${weekMort} birds in the last 7 days (${weekRate.toFixed(1)}% of the flock).`);

  // 3) Feed per bird deviation (weight 15) — last 3 days vs feed plan implied by growth
  const recent = sorted.slice(-3);
  if (recent.length === 3) {
    const expectedFeed = recent.reduce((a, e) => {
      return a + expectedFeedPerBirdOnDay(flock.breed, e.dayNumber) * alive;
    }, 0);
    const actualFeed = recent.reduce((a, e) => a + e.feedKg, 0);
    const dev = expectedFeed > 0 ? Math.abs(actualFeed - expectedFeed) / expectedFeed : 0;
    const feedPts = dev <= 0.1 ? 0 : dev >= 0.35 ? 15 : ((dev - 0.1) / 0.25) * 15;
    score -= feedPts;
    if (dev > 0.15) {
      const dir = actualFeed < expectedFeed ? 'lower' : 'higher';
      flags.push(`Feed intake is ${dir} than the growth plan by ${(dev * 100).toFixed(0)}% over the last 3 days — check feeders, temperature or disease.`);
    }
  }

  // 4) Temperature fit (weight 15) — mean deviation from ideal over last 3 records
  const temps = sorted.slice(-3).filter((e) => e.tempC != null);
  if (temps.length) {
    const dev = temps.reduce((a, e) => a + Math.abs(e.tempC - IDEAL_TEMP(e.dayNumber)), 0) / temps.length;
    const tempPts = dev <= 1 ? 0 : dev >= 4 ? 15 : ((dev - 1) / 3) * 15;
    score -= tempPts;
    if (dev > 2) flags.push(`House temperature is off the ideal curve by ~${dev.toFixed(1)}°C on average — verify thermostat and ventilation.`);
  }

  // 5) Vaccination program status (weight 15) — mode aware
  if (flock.vaccinationMode === 'NONE') {
    // Unvaccinated flocks: no overdue penalty (nothing scheduled), but a fixed
    // biosecurity-risk penalty. Their protection is daily disinfection discipline.
    score -= 6;
    flags.push('Flock is unvaccinated (biosecurity-only program) — strict footbaths, water sanitation and visitor control are critical; review with your vet.');
  } else {
    const overdue = (vaccines || []).filter((v) => v.status === 'PENDING' && new Date(v.dueDate) < today);
    const vacPts = overdue.length === 0 ? 0 : Math.min(15, 5 + overdue.length * 3);
    score -= vacPts;
    if (overdue.length) flags.push(`${overdue.length} vaccination(s) overdue — ${overdue.slice(0, 2).map((v) => v.vaccine).join(', ')}${overdue.length > 2 ? ' …' : ''}.`);
    const skippedNoReason = (vaccines || []).filter((v) => v.status === 'SKIPPED' && !v.skippedReason);
    if (skippedNoReason.length) {
      score -= 3;
      flags.push(`${skippedNoReason.length} skipped dose(s) without a recorded reason — note why (vet advice, low-risk area) so the advisor can compensate.`);
    }
  }

  // 6) Growth vs target (weight 10) — latest manual/analysed weight
  const lastW = [...sorted].reverse().find((e) => e.avgWeight);
  if (lastW) {
    const target = W(lastW.dayNumber);
    const gap = (lastW.avgWeight - target) / target;
    const wPts = gap >= -0.05 ? 0 : gap <= -0.2 ? 10 : ((-gap - 0.05) / 0.15) * 10;
    score -= wPts;
    if (gap < -0.08) flags.push(`Latest average weight (${lastW.avgWeight} kg) is ${(-gap * 100).toFixed(0)}% below the ${breedTargetLabel(flock.breed)} day-${lastW.dayNumber} target (${target.toFixed(2)} kg).`);
  }

  // 7) AI health alerts — Poop Scan disease findings (weight up to 12)
  const weekAgo = today.getTime() - 7 * 86400000;
  const recentScans = scans.filter((s) => new Date(s.createdAt).getTime() >= weekAgo);
  const worstScan = recentScans.find((s) => s.severity === 'High') || recentScans.find((s) => s.severity === 'Medium');
  if (worstScan) {
    const pts = worstScan.severity === 'High' ? 12 : 6;
    score -= pts;
    flags.push(`Poop Scan flagged ${worstScan.prediction} (${Math.round(worstScan.confidence)}% confidence) — treat the flock and re-screen after the course.`);
  }

  // 8) AI audio stress (weight up to 8) — High alert in the last 48 h
  const recentAudio = audio.filter((s) => new Date(s.createdAt).getTime() >= today.getTime() - 2 * 86400000);
  const worstAudio = recentAudio.find((s) => s.alertLevel === 'High') || recentAudio.find((s) => s.alertLevel === 'Medium');
  if (worstAudio) {
    const pts = worstAudio.alertLevel === 'High' ? 8 : 4;
    score -= pts;
    flags.push(`Audio scan measured flock stress ${Math.round(worstAudio.stressScore)}/100 (${worstAudio.alertLevel}) — inspect for heat, crowding or respiratory signs.`);
  }

  score = Math.max(0, Math.round(score));
  let grade = score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Watch' : 'Alert';
  // A live disease or stress alert should never read as a perfect report.
  if (worstScan?.severity === 'High') grade = grade === 'Excellent' ? 'Watch' : grade;
  if (worstAudio?.alertLevel === 'High' && grade === 'Excellent') grade = 'Good';
  if (!flags.length) flags.push('All monitored signals are within normal range — keep the routine going.');

  return { score, grade, flags, mortPct: Math.round(mortPct * 10) / 10, alive, todayNum };
}

function breedTargetLabel(breed) {
  return breed === 'Ross308' ? 'Ross 308' : 'Cobb 430Y';
}
