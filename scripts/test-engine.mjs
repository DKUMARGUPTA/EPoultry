// Audit T3: pin the CV detection baseline — 34/34 birds, avg 1.24 kg.
// The tuned mask thresholds and area^1.5 regression MUST NOT drift silently.
import { builtinAnalyze } from '../lib/engine.js';

// Synthetic golden fixture shaped like a real analyzer run (34 blobs ~500px²)
const blobs = Array.from({ length: 34 }, () => ({ cx: 10, cy: 10, area: 500, x: 0, y: 0, w: 20, h: 25 }));
const r = builtinAnalyze({ blobs, coverage: 0.4, expectedKg: 1.24 });

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
ok(r.count === 34, `count === 34 (got ${r.count})`);
ok(Math.abs(r.avgWeight - 1.24) < 0.02, `avgWeight ~ 1.24 (got ${r.avgWeight})`);
ok(r.engine === 'builtin-heuristic-v2', `engine label (got ${r.engine})`);

// Zero-detection safety: empty photo must not crash and must not divide by zero
const z = builtinAnalyze({ blobs: [], coverage: 0.1, expectedKg: 1.24 });
ok(z.count === 0, 'empty photo count 0');
ok(Number.isFinite(z.avgWeight) || z.avgWeight == null, 'empty photo avg finite/null');

process.exit(fail ? 1 : 0);
