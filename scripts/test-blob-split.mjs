// Merged-blob splitting v2 tests — geometry-aware units in lib/engine.js.
// Pins three behaviors the naive area-ratio split got wrong:
//   1. side-by-side cluster (wide, gappy bbox)  → split into units
//   2. close-up single bird (tight bbox)        → kept as ONE bird
//   3. virtual birds distributed along the split axis (no stacked overlay)
// AND the golden CV baseline (34 identical blobs) must stay untouched.
import { builtinAnalyze } from '../lib/engine.js';

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok:', name); } else { fail++; console.log('  FAIL:', name); } };

// Baseline flock: 10 normal birds (area 500) + 1 wide side-by-side PAIR.
// A pair of touching birds: bbox 2x wide, low fill (gap between them).
const pair = { cx: 300, cy: 100, area: 1000, x: 200, y: 70, w: 200, h: 60 }; // fill = 1000/12000 = 0.083, aspect 3.3
const blobs = Array.from({ length: 10 }, (_, i) => ({ cx: 50 + (i % 5) * 60, cy: 200 + Math.floor(i / 5) * 60, area: 500, x: 0, y: 0, w: 20, h: 25 }));
blobs.push(pair);
const r = builtinAnalyze({ blobs, coverage: 0.3, expectedKg: 1.25 });

ok(r.count === 12, `pair splits into 2 → count 12 (got ${r.count})`);
ok(r.notes.some((n) => /merged\/overlapping/.test(n)), 'merged note present');
const pairBirds = r.birds.filter((b) => Math.abs(b.cy - 100) < 30);
ok(pairBirds.length === 2, 'pair produced 2 virtual birds on its row');
const pairCx = pairBirds.map((b) => b.cx).sort((a, b) => a - b);
ok(Math.abs(pairCx[0] - 250) < 2 && Math.abs(pairCx[1] - 350) < 2, `virtual birds distributed along x (${pairCx.join(',')}) — not stacked on centroid`);
// each unit = area 500 vs median 500 → weight = 1.25
ok(pairBirds.every((b) => Math.abs(b.weight - 1.25) < 0.02), 'each split unit weights ≈ unit area bird (1.25)');

// Close-up SINGLE bird: area ratio 1.8 vs median but tight bird-like bbox
const closeUp = { cx: 60, cy: 60, area: 900, x: 10, y: 15, w: 30, h: 32 }; // fill = 900/960 = 0.94, aspect 1.07
const blobs2 = Array.from({ length: 10 }, () => ({ cx: 200, cy: 200, area: 500, x: 0, y: 0, w: 20, h: 25 }));
blobs2.push(closeUp);
const r2 = builtinAnalyze({ blobs: blobs2, coverage: 0.3, expectedKg: 1.25 });
ok(r2.count === 11, `close-up single NOT split → count 11 (got ${r2.count})`);
ok(r2.notes.some((n) => /single birds/.test(n)), 'single-large note present');
const big = r2.birds.find((b) => Math.abs(b.cx - 60) < 1 && Math.abs(b.cy - 60) < 1);
// weight = expectedKg * clamp((area/median)^1.5, 0.45, 1.9) → 1.8^1.5 = 2.415 clamps to 1.9
ok(big && Math.abs(big.weight - 1.25 * 1.9) < 0.05, 'close-up bird weighted at clamp ceiling (1.25×1.9)');

// Vertical stacked TRIO: tall bbox, gappy
const trio = { cx: 300, cy: 300, area: 1500, x: 285, y: 150, w: 30, h: 300 }; // fill = 1500/9000 = 0.167, aspect 10
const blobs3 = Array.from({ length: 10 }, () => ({ cx: 100, cy: 100, area: 500, x: 0, y: 0, w: 20, h: 25 }));
blobs3.push(trio);
const r3 = builtinAnalyze({ blobs: blobs3, coverage: 0.3, expectedKg: 1.25 });
ok(r3.count === 13, `stacked trio splits into 3 → count 13 (got ${r3.count})`);
const trioCy = r3.birds.filter((b) => Math.abs(b.cx - 300) < 1).map((b) => b.cy).sort((a, b) => a - b);
ok(trioCy.length === 3 && Math.abs(trioCy[0] - 200) < 2 && Math.abs(trioCy[2] - 400) < 2, 'trio distributed along y (200/300/400)');

// Extreme area dominance with roundish bbox (ratio 4.0) → still split (area dominates)
const giant = { cx: 400, cy: 400, area: 2000, x: 380, y: 380, w: 46, h: 46 }; // fill 0.945 but ratio 4.0 ≥ 2.6
const blobs4 = Array.from({ length: 10 }, () => ({ cx: 100, cy: 100, area: 500, x: 0, y: 0, w: 20, h: 25 }));
blobs4.push(giant);
const r4 = builtinAnalyze({ blobs: blobs4, coverage: 0.3, expectedKg: 1.25 });
ok(r4.count === 14, `extreme ratio 4.0 still splits → count 14 (got ${r4.count})`);

// GOLDEN baseline: 34 identical blobs — untouched by v2
const golden = Array.from({ length: 34 }, () => ({ cx: 10, cy: 10, area: 500, x: 0, y: 0, w: 20, h: 25 }));
const g = builtinAnalyze({ blobs: golden, coverage: 0.4, expectedKg: 1.24 });
ok(g.count === 34, `golden baseline count 34 (got ${g.count})`);
ok(Math.abs(g.avgWeight - 1.24) < 0.02, `golden baseline avg ≈ 1.24 (got ${g.avgWeight})`);

console.log(fail ? `\nBLOB-SPLIT V2 TESTS: ${pass} passed, ${fail} FAILED` : `\nBLOB-SPLIT V2 TESTS: ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
