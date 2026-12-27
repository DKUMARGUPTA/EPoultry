// Fecal classifier eval harness — golden clinical fixtures for lib/fecal.js.
// Methodology adopted from the eval-driven tuning discipline documented in the
// roboflow/computer-vision-skills catalog ("workflow-from-eval", Apache-2.0 —
// methodology only): an approved example suite that ONLY GROWS. Every future
// retune of classifyFecal rule weights must re-run this suite; a case can be
// re-adjudicated only with a written clinical reason in the fixture comment.
//
// Fixtures are pixel-bucket feature vectors of the shape extractFeatures()
// produces (ratios sum ≈ 1 with 'other' filling the remainder).
import { classifyFecal } from '../lib/fecal.js';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log(`  ok: ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
};

// Helper: build a full feature vector with 'other' absorbing the remainder.
const F = ({ brown = 0, red = 0, green = 0, yellow = 0, white = 0, orange = 0, black = 0, brightness = 128, contrast = 45, edgeDensity = 0.08 }) => {
  const used = brown + red + green + yellow + white + orange + black;
  return { brown, red, green, yellow, white, orange, black, other: Math.max(0, 1 - used), brightness, contrast, edgeDensity };
};

const CASES = [
  {
    name: 'healthy — brown dropping, traces of white urates only',
    f: F({ brown: 0.74, white: 0.04, black: 0.03 }),
    want: 'Healthy', minConf: 60, severity: 'Low',
  },
  {
    name: 'healthy — normal brown, no urate excess',
    f: F({ brown: 0.8, white: 0.02 }),
    want: 'Healthy', minConf: 65, severity: 'Low',
  },
  {
    name: 'coccidiosis — clear blood (red) streaks on brown',
    f: F({ brown: 0.5, red: 0.12, white: 0.03 }),
    want: 'Coccidiosis', minConf: 45,
  },
  {
    name: 'coccidiosis — visible orange bile/blood tinge (≥0.16 crosses the blood gate)',
    f: F({ brown: 0.5, orange: 0.18, white: 0.02 }),
    want: 'Coccidiosis', minConf: 40,
  },
  {
    name: 'salmonella — greenish droppings with white urates',
    f: F({ brown: 0.2, green: 0.22, white: 0.2 }),
    want: 'Salmonella', minConf: 35,
  },
  {
    name: 'salmonella — white urate dominant (no green)',
    f: F({ brown: 0.25, white: 0.45 }),
    want: 'Salmonella', minConf: 35,
  },
  {
    name: 'newcastle — strongly green with dark necrotic bits',
    f: F({ brown: 0.15, green: 0.42, black: 0.14 }),
    want: 'Newcastle', minConf: 35,
  },
  {
    name: 'boundary — moderate orange without red stays Healthy (diet pigment, re-adjudicated 2026-12-27)',
    f: F({ brown: 0.55, orange: 0.1, white: 0.02 }),
    want: 'Healthy', minConf: 60,
  },
  {
    name: 'boundary — trace orange below blood threshold stays Healthy',
    f: F({ brown: 0.7, orange: 0.04, white: 0.03 }),
    want: 'Healthy', minConf: 50,
  },
  {
    name: 'boundary — mild green without urates stays out of High-severity calls',
    f: F({ brown: 0.55, green: 0.08, white: 0.05 }),
    want: 'Healthy', minConf: 30,
  },
];

console.log('Fecal classifier eval suite (suite only grows):');
for (const c of CASES) {
  const r = classifyFecal(c.f);
  ok(r.prediction === c.want, c.name, `→ got ${r.prediction} (${r.confidence}%) want ${c.want}`);
  ok(r.confidence >= (c.minConf || 0), `  confidence ≥ ${c.minConf}`, `got ${r.confidence}`);
  if (c.severity) ok(r.severity === c.severity, `  severity ${c.severity}`, `got ${r.severity}`);
  // structural invariants every result must satisfy
  const sum = Object.values(r.probabilities).reduce((a, b) => a + b, 0);
  ok(Math.abs(sum - 100) < 1.5, `  probabilities sum ≈ 100 (${Math.round(sum * 10) / 10})`);
  ok(typeof r.action === 'string' && r.action.length > 20, '  has action guidance');
  ok(/not a diagnosis/i.test(r.disclaimer), '  carries disclaimer');
  // C7 invariant: never names a medicine
  ok(!/\b(amprolium|toltrazuril|sulfadimidine|enrofloxacin|antibiotic dose)\b/i.test(r.action), '  no drug names in action (audit C7)');
}

console.log(fail ? `\nFECAL EVAL: ${pass} passed, ${fail} FAILED` : `\nFECAL EVAL: ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
