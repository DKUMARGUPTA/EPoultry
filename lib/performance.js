// TaulCam — flock performance & economics engine.
// Standard references: Cobb-Vantress / Ross 308 performance objectives (approx,
// rounded values used for benchmarking — not official publishings).

import { getExpectedWeight } from '@/lib/growth';

// Approximate cumulative feed conversion (kg feed / kg live weight) by age.
// Benchmarks reflect typical good commercial performance (Cobb-Vantress /
// Ross objectives are genetic potential; field results in India run higher).
export const FCR_ANCHORS = {
  Cobb430Y: { 0: 0, 7: 0.95, 14: 1.25, 21: 1.42, 28: 1.55, 35: 1.68, 42: 1.8, 49: 1.92, 56: 2.05 },
  Ross308: { 0: 0, 7: 0.97, 14: 1.27, 21: 1.44, 28: 1.57, 35: 1.7, 42: 1.82, 49: 1.94, 56: 2.08 },
};

/**
 * Daily (marginal) FCR — young birds convert better, efficiency drops with age.
 * Used to build realistic day-wise feed targets: ~1.04 at day 1 → ~1.7 at day 40.
 */
export function dailyFCR(day) {
  return Math.round((1.02 + Math.max(0, day) * 0.017) * 100) / 100;
}

/** Expected feed for ONE specific day (kg/bird): daily gain × age-based FCR + small maintenance. */
export function expectedFeedPerBirdOnDay(breed, day) {
  const gain = Math.max(0, getExpectedWeight(breed, day).mixed - getExpectedWeight(breed, Math.max(0, day - 1)).mixed);
  return gain * dailyFCR(day) + 0.004;
}

// Standard weekly livability targets (approx industry norms, % alive at end of day 7/14/21/28/35/42).
const IDEAL_TEMP = (day) => (day <= 3 ? 33.5 : day <= 7 ? 32 : day <= 14 ? 30 : day <= 21 ? 28 : day <= 28 ? 26.5 : 24.5);

export function idealTemp(day) {
  return IDEAL_TEMP(day);
}

/** Expected cumulative feed per bird (kg) from day a to day b inclusive (0 => day 1). */
export function expectedFeedPerBird(breed, fromDay, toDay) {
  let total = 0;
  for (let d = Math.max(1, fromDay); d <= toDay; d++) {
    total += expectedFeedPerBirdOnDay(breed, d);
  }
  return total;
}

/** Expected water per bird (L) — standard water:feed ratio ~1.9 for broilers. */
export function expectedWaterPerBird(breed, fromDay, toDay) {
  return expectedFeedPerBird(breed, fromDay, toDay) * 1.9;
}

/** Interpolated standard cumulative FCR at a given day. */
export function standardFCR(breed, day) {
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

/**
 * European Production Efficiency Factor (EPEF):
 *   EPEF = livability% × avgLiveKg ÷ (ageDays × FCR) × 100
 * Benchmarks: >400 excellent · 350-400 good · 300-350 average · <300 needs attention.
 */
export function computeEPEF({ livabilityPct, avgWeightKg, ageDays, fcr }) {
  if (!livabilityPct || !avgWeightKg || !ageDays || !fcr || fcr <= 0) return null;
  return Math.round(((livabilityPct * avgWeightKg) / (ageDays * fcr)) * 100 * 10) / 10;
}

export function epefGrade(epef) {
  if (epef == null) return { label: '—', color: '#5f6368' };
  if (epef >= 400) return { label: 'Excellent', color: '#137333' };
  if (epef >= 350) return { label: 'Good', color: '#1a73e8' };
  if (epef >= 300) return { label: 'Average', color: '#e37400' };
  return { label: 'Needs attention', color: '#d93025' };
}

/**
 * Full flock performance snapshot from DB rows.
 * avgWeight: latest sample; falls back to the breed curve when no manual sample exists.
 */
export function computeFlockPerformance({ flock, entries, today = new Date() }) {
  if (!flock) return null;
  const sorted = [...entries].sort((a, b) => a.dayNumber - b.dayNumber);
  const day = Math.max(1, Math.floor((new Date(today).setHours(0, 0, 0, 0) - new Date(flock.startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);
  const dead = sorted.reduce((a, e) => a + e.mortality, 0);
  const alive = Math.max(0, flock.chickCount - dead);
  const feed = sorted.reduce((a, e) => a + (e.feedKg || 0), 0);
  const water = sorted.reduce((a, e) => a + (e.waterL || 0), 0);
  const latest = [...sorted].reverse().find((e) => e.avgWeight);
  const expectedNow = getExpectedWeight(flock.breed, day).mixed;
  // Project the most recent sample forward along the breed curve so FCR and
  // EPEF reflect CURRENT live weight, not a stale week-old sample.
  const sampleTargetThen = latest ? getExpectedWeight(flock.breed, latest.dayNumber).mixed : null;
  const projectedW = latest && sampleTargetThen
    ? latest.avgWeight * (expectedNow / sampleTargetThen)
    : expectedNow;
  const avgW = projectedW;
  const sampleW = latest?.avgWeight || null;
  const liveW = alive * avgW;
  const livabilityPct = flock.chickCount ? (alive / flock.chickCount) * 100 : 0;
  const mortalityPct = 100 - livabilityPct;
  const fcr = liveW > 0 && feed > 0 ? feed / liveW : null;
  const stdFcr = standardFCR(flock.breed, day);
  const stdFeedPerBird = expectedFeedPerBird(flock.breed, 1, day);
  const feedPerBird = alive > 0 ? feed / alive : null;
  const feedDevPct = feedPerBird && stdFeedPerBird ? ((feedPerBird - stdFeedPerBird) / stdFeedPerBird) * 100 : null;
  const wfr = water > 0 && feed > 0 ? water / feed : null;
  const epef = computeEPEF({ livabilityPct, avgWeightKg: avgW, ageDays: day, fcr: fcr || stdFcr });

  return {
    day, dead, alive, feed, water, latest, avgW: Math.round(avgW * 100) / 100, sampleW, expectedNow, liveW,
    livabilityPct: Math.round(livabilityPct * 10) / 10,
    mortalityPct: Math.round(mortalityPct * 10) / 10,
    fcr: fcr != null ? Math.round(fcr * 100) / 100 : null,
    stdFcr,
    fcrDelta: fcr != null ? Math.round((fcr - stdFcr) * 100) / 100 : null,
    feedPerBird: feedPerBird != null ? Math.round(feedPerBird * 100) / 1000 : null,
    stdFeedPerBird: Math.round(stdFeedPerBird * 100) / 100,
    feedDevPct: feedDevPct != null ? Math.round(feedDevPct * 10) / 10 : null,
    wfr: wfr != null ? Math.round(wfr * 100) / 100 : null,
    epef,
  };
}

/**
 * Harvest projection: when will the flock hit the target weight, what will the
 * remaining feed cost be, and what revenue/profit can be expected at harvest.
 */
export function projectHarvest({ breed, startDate, chickCount, dead, alive, feedSoFarKg, costSoFar, targetKg = 2.2, salePrice = 92, feedPrice = 34, maxDay = 70, today = new Date() }) {
  const day = Math.max(1, Math.floor((new Date(today).setHours(0, 0, 0, 0) - new Date(startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);
  const W = (d) => getExpectedWeight(breed, d).mixed;
  let targetDay = null;
  for (let d = day; d <= maxDay; d++) {
    if (W(d) >= targetKg) { targetDay = d; break; }
  }
  if (targetDay == null) return null;

  // Remaining feed: expected per-bird feed from day+1..targetDay × current alive
  const remainingFeedPerBird = expectedFeedPerBird(breed, day + 1, targetDay);
  const remainingFeedKg = Math.round(remainingFeedPerBird * alive);
  const remainingFeedCost = Math.round(remainingFeedKg * feedPrice);
  const projectedLiveKg = Math.round(alive * targetKg * 10) / 10;
  const projectedRevenue = Math.round(projectedLiveKg * salePrice);
  const projectedTotalCost = Math.round((costSoFar ?? 0) + remainingFeedCost);
  const projectedProfit = projectedRevenue - projectedTotalCost;
  const daysToHarvest = targetDay - day;
  const harvestDate = new Date(new Date(startDate).getTime() + (targetDay - 1) * 86400000);

  return {
    targetKg, targetDay, daysToHarvest, harvestDate,
    remainingFeedKg, remainingFeedCost,
    projectedLiveKg, projectedRevenue, projectedTotalCost, projectedProfit,
    breakEvenPrice: projectedLiveKg > 0 ? Math.round((projectedTotalCost / projectedLiveKg) * 10) / 10 : null,
    onTrackToday: W(day) >= targetKg,
  };
}
