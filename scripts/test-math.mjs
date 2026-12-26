// TaulCam — math & engine validation (run: node scripts/test-math.mjs)
// Copies aliased libs to /tmp with relative imports so plain node can run them.
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const root = new URL('..', import.meta.url).pathname;
const tmp = '/tmp/tc-math';
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
for (const f of ['growth.js', 'performance.js', 'fecal.js', 'audio.js', 'breed.js', 'welfare.js']) {
  let s = fs.readFileSync(path.join(root, 'lib', f), 'utf8');
  s = s.replace(/@\/lib\/([a-z.]+)/g, './$1').replace(/\.\/([a-z]+)(?!\.js|\.node)/g, './$1.js');
  fs.writeFileSync(path.join(tmp, f), s);
}

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name); } };

const G = await import(tmp + '/growth.js');
const P = await import(tmp + '/performance.js');
const F = await import(tmp + '/fecal.js');
const A = await import(tmp + '/audio.js');
const B = await import(tmp + '/breed.js');
const W = await import(tmp + '/welfare.js');

// --- Growth curve sanity ---
for (const breed of ['Cobb430Y', 'Ross308']) {
  let monotonic = true;
  let prev = 0;
  for (let d = 0; d <= 56; d++) {
    const w = G.getExpectedWeight(breed, d).mixed;
    if (w < prev - 1e-9 || w < 0) { monotonic = false; break; }
    prev = w;
  }
  ok(monotonic, `${breed} curve is monotonic non-decreasing 0-56d`);
  ok(Math.abs(G.getExpectedWeight(breed, 42).mixed - G.BREEDS[breed].anchors[42].mixed) < 1e-9, `${breed} day-42 hits the official anchor`);
}

// --- Standard FCR sanity ---
ok(P.standardFCR('Cobb430Y', 21) === 1.2 && P.standardFCR('Cobb430Y', 42) === 1.62, 'stdFCR anchors exact at 21d & 42d');
ok(P.standardFCR('Cobb430Y', 10) > 0.8 && P.standardFCR('Cobb430Y', 10) < 0.95, 'stdFCR interpolates at 10d');
const fcrCurve = Array.from({ length: 57 }, (_, d) => P.standardFCR('Cobb430Y', d));
ok(fcrCurve.every((v, i) => i === 0 || v >= fcrCurve[i - 1]), 'stdFCR monotonic non-decreasing');

// --- EPEF ---
const e1 = P.computeEPEF({ livabilityPct: 95, avgWeightKg: 2.6, ageDays: 40, fcr: 1.6 });
ok(Math.abs(e1 - ((95 * 2.6) / (40 * 1.6)) * 100) < 0.2, `EPEF formula correct (got ${e1})`);
ok(P.computeEPEF({ livabilityPct: 0, avgWeightKg: 2, ageDays: 30, fcr: 1.5 }) === null, 'EPEF handles zero livability gracefully (null, no NaN)');
ok(P.computeEPEF({ livabilityPct: 96, avgWeightKg: 0, ageDays: 30, fcr: 1.5 }) === null, 'EPEF handles zero weight gracefully (null, no NaN)');
ok(P.epefGrade(420).label === 'Excellent' && P.epefGrade(310).label === 'Average', 'EPEF grade bands');

// --- Feed expectations ---
const feedPerBird26 = P.expectedFeedPerBird('Cobb430Y', 1, 26);
ok(feedPerBird26 > 2 && feedPerBird26 < 2.6, `cumulative feed/bird by day 26 plausible (${feedPerBird26.toFixed(2)} kg)`);

// --- Harvest projection ---
const h = P.projectHarvest({
  breed: 'Cobb430Y', startDate: new Date(Date.now() - 25 * 86400000),
  chickCount: 5000, dead: 100, alive: 4900, feedSoFarKg: 6250, costSoFar: 400000,
  targetKg: 2.2, salePrice: 92, feedPrice: 34,
});
ok(h && h.targetDay >= 27 && h.targetDay <= 45, `harvest target day plausible (${h.targetDay})`);
ok(h.projectedRevenue === Math.round(h.projectedLiveKg * 92), 'revenue math consistent');
ok(h.projectedProfit === h.projectedRevenue - h.projectedTotalCost, 'profit math consistent');
ok(h.breakEvenPrice > 0 && h.breakEvenPrice < 92, `breakeven price sensible (${h.breakEvenPrice})`);

// --- Fecal classifier ---
const healthy = F.classifyFecal({ brown: 0.55, red: 0.005, green: 0.01, yellow: 0.01, white: 0.02, orange: 0.02, black: 0.08 });
const bloody = F.classifyFecal({ brown: 0.35, red: 0.09, green: 0.03, yellow: 0.02, white: 0.03, orange: 0.06, black: 0.1 });
const greenish = F.classifyFecal({ brown: 0.15, red: 0.01, green: 0.22, yellow: 0.18, white: 0.12, orange: 0.02, black: 0.05 });
ok(healthy.prediction === 'Healthy', `brown sample -> Healthy (got ${healthy.prediction})`);
ok(bloody.prediction === 'Coccidiosis', `bloody sample -> Coccidiosis (got ${bloody.prediction})`);
ok(['Salmonella', 'Newcastle'].includes(greenish.prediction), `green-yellow sample -> Salmonella/NCD (got ${greenish.prediction})`);
for (const r of [healthy, bloody, greenish]) {
  const sum = Object.values(r.probabilities).reduce((a, b) => a + b, 0);
  ok(Math.abs(sum - 100) < 1.5, `probabilities sum ~100 (${sum.toFixed(1)}) for ${r.prediction}`);
  ok(r.confidence > 0 && r.confidence <= 100, `confidence in range for ${r.prediction}`);
}

// --- Audio scorer ---
const calm = A.scoreAudio({ durationSec: 25, rms: 0.08, rmsStd: 0.04, peakRatio: 0.05, peakRate: 4, zcr: 0.1, silenceRatio: 0.4 });
const stress = A.scoreAudio({ durationSec: 25, rms: 0.2, rmsStd: 0.14, peakRatio: 0.5, peakRate: 50, zcr: 0.28, silenceRatio: 0.1 });
ok(calm.stressScore < stress.stressScore, 'stress score ranks calm < stressed');
ok(calm.alertLevel === 'Low' && stress.alertLevel === 'High', `alert levels correct (${calm.alertLevel}/${stress.alertLevel})`);
ok(stress.stressScore >= 0 && stress.stressScore <= 100, 'stress score bounded 0-100');
ok(calm.flags.length > 0 && stress.flags.length > 0, 'always emits guidance flags');

// --- Breed suggestion ---
const white = B.suggestBreed({ white: 0.55, yellow: 0.1, brown: 0.05, black: 0.02, orange: 0.05 });
const desi = B.suggestBreed({ white: 0.05, yellow: 0.05, brown: 0.4, black: 0.25, orange: 0.02 });
ok(['Cobb430Y', 'Ross308'].includes(white.suggestion), `white plumage -> white broiler (got ${white.suggestion})`);
ok(desi.suggestion === 'Desi', `brown/dark plumage -> Desi (got ${desi.suggestion})`);
const whiteSum = white.candidates.reduce((a, c) => a + c.confidence, 0);
ok(Math.abs(whiteSum - 100) < 1.5, `breed probabilities sum ~100 (${whiteSum.toFixed(1)})`);

// --- Welfare score ---
const flock = { id: 1, code: 'T', breed: 'Cobb430Y', startDate: new Date(Date.now() - 25 * 86400000), chickCount: 5000, status: 'ACTIVE' };
const entries = [];
for (let d = 1; d <= 26; d++) {
  const W26 = G.getExpectedWeight('Cobb430Y', d).mixed;
  const gain = Math.max(0, W26 - G.getExpectedWeight('Cobb430Y', d - 1).mixed);
  entries.push({ dayNumber: d, date: new Date(Date.now() - (26 - d) * 86400000), mortality: 2, feedKg: (gain * 1.55 + 0.01) * 4950, waterL: (gain * 1.55 + 0.01) * 4950 * 1.9, avgWeight: d === 21 ? W26 : null, minWeight: null, maxWeight: null, tempC: d <= 7 ? 33.5 : d <= 14 ? 31 : 29, notes: null });
}
const vaccines = [{ status: 'DONE', dueDate: new Date() }, { status: 'PENDING', dueDate: new Date(Date.now() + 86400000 * 5) }];
const wf = W.computeWelfareScore({ flock, entries, vaccines });
ok(wf && wf.score >= 0 && wf.score <= 100, `welfare score bounded (got ${wf?.score})`);
ok(wf.grade && ['Excellent', 'Good', 'Watch', 'Alert'].includes(wf.grade), `welfare grade valid (${wf?.grade})`);
ok(wf.alive === 4948, `alive computed from entries (got ${wf.alive})`);
// bad case: heavy mortality + overdue vaccines
const badEntries = entries.map((e, i) => ({ ...e, mortality: i < 7 ? 40 : 8 }));
const badWf = W.computeWelfareScore({ flock, entries: badEntries, vaccines: [{ status: 'PENDING', dueDate: new Date(Date.now() - 86400000 * 3) }] });
ok(badWf.score < wf.score, `welfare penalizes bad management (${badWf.score} < ${wf.score})`);
ok(badWf.grade === 'Alert' || badWf.grade === 'Watch', `bad case graded seriously (${badWf.grade})`);

console.log(`\nMATH RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
