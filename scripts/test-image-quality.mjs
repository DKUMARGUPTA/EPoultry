// Quality gate unit tests — lib/image-quality.js
// Pins the block/warn thresholds so retake guidance stays stable.
import { assessScanQuality, computeImageStats } from '../lib/image-quality.js';

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ok:', name); } else { fail++; console.log('  FAIL:', name); } };

// 1. Good scan — bright, contrasty, sharp
const good = assessScanQuality({ brightness: 132, contrast: 48, edgeDensity: 0.09, coverage: 0.32 }, { module: 'weight' });
ok(good.ok === true, 'good photo passes');
ok(good.score >= 90, `good photo high score (${good.score})`);
ok(good.issues.length === 0, 'good photo has no issues');

// 2. Too dark — must block
const dark = assessScanQuality({ brightness: 40, contrast: 42, edgeDensity: 0.07 }, { module: 'weight' });
ok(dark.ok === false, 'dark photo blocked');
ok(dark.issues.some((i) => i.code === 'too_dark' && i.severity === 'block'), 'dark issue is blocking');
ok(/lights|flash/i.test(dark.issues[0].message), 'dark guidance mentions light');

// 3. Overexposed — must block
const blown = assessScanQuality({ brightness: 245, contrast: 30, edgeDensity: 0.05 }, { module: 'weight' });
ok(blown.ok === false && blown.issues.some((i) => i.code === 'overexposed'), 'overexposed photo blocked');

// 4. Flat/hazy — must block
const flat = assessScanQuality({ brightness: 140, contrast: 12, edgeDensity: 0.06 }, { module: 'weight' });
ok(flat.ok === false && flat.issues.some((i) => i.code === 'low_contrast'), 'low contrast photo blocked');

// 5. Blurry/featureless — must block
const blurry = assessScanQuality({ brightness: 140, contrast: 55, edgeDensity: 0.008 }, { module: 'weight' });
ok(blurry.ok === false && blurry.issues.some((i) => i.code === 'blurry'), 'blurry photo blocked');

// 6. Soft focus weight module — warn only, still passes
const soft = assessScanQuality({ brightness: 140, contrast: 55, edgeDensity: 0.03 }, { module: 'weight' });
ok(soft.ok === true && soft.issues.some((i) => i.code === 'soft_focus' && i.severity === 'warn'), 'soft focus warns without blocking (weight)');

// 7. Fecal module ignores weight-only soft-focus warn
const softFecal = assessScanQuality({ brightness: 140, contrast: 55, edgeDensity: 0.03 }, { module: 'fecal' });
ok(softFecal.ok === true && softFecal.issues.length === 0, 'fecal module tolerates soft focus');

// 8. Overcrowded frame — warn only (weight)
const crowd = assessScanQuality({ brightness: 132, contrast: 48, edgeDensity: 0.09, coverage: 0.62 }, { module: 'weight' });
ok(crowd.ok === true && crowd.issues.some((i) => i.code === 'overcrowded'), 'overcrowded warns without blocking');

// 9. Score bounds: worst case (all blocks) → 30, not negative
const worst = assessScanQuality({ brightness: 40, contrast: 10, edgeDensity: 0.001 }, { module: 'weight' });
ok(worst.score >= 0 && worst.score <= 100, `score stays in 0..100 (got ${worst.score})`);

// 10. computeImageStats on a synthetic gradient (uniform → zero edges, mid brightness)
const w = 16, h = 16;
const px = new Uint8ClampedArray(w * h * 4);
for (let i = 0; i < w * h; i++) { px[i * 4] = 100; px[i * 4 + 1] = 100; px[i * 4 + 2] = 100; px[i * 4 + 3] = 255; }
const stats = computeImageStats(px, w, h);
ok(Math.abs(stats.brightness - 100) < 1, `uniform gray brightness ≈ 100 (${stats.brightness})`);
ok(stats.edgeDensity === 0, 'uniform gray has zero edges');

// 11. 2px-wide stripes → neighboring samples differ → high edge density
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const v = Math.floor(x / 2) % 2 ? 250 : 10;
  const i = (y * w + x) * 4;
  px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 255;
}
const stats2 = computeImageStats(px, w, h);
ok(stats2.edgeDensity > 0.2, `2px stripes have high edge density (${stats2.edgeDensity})`);

console.log(fail ? `\nIMAGE-QUALITY TESTS: ${pass} passed, ${fail} FAILED` : `\nIMAGE-QUALITY TESTS: ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
