// TaulCam v7 — built-in fecal screening classifier (builtin-fecal-v1)
// Input: pixel-bucket features computed in the browser from a dropping photo
// (canvas downscaled to 128px, each pixel classified into color buckets).
// Output: 4-class screening result consistent with the HF fecal-health taxonomy
// (Healthy / Coccidiosis / Salmonella / Newcastle) — a screening aid, not a vet diagnosis.

const CLASSES = ['Healthy', 'Coccidiosis', 'Salmonella', 'Newcastle'];

const ACTIONS = {
  Healthy: 'No action needed. Keep monitoring — rescan after 24-48 hours if the bird shows any behaviour change.',
  Coccidiosis: 'Likely coccidiosis: isolate affected birds, keep litter dry, start an anticoccidial course (toltrazuril or amprolium as per your vet), add vitamins A & K to support recovery.',
  Salmonella: 'Possible salmonellosis: tighten biosecurity, disinfect waterers/feeders, consider an antibiotic sensitivity test and report persistent cases. Hygiene is critical — wash hands after handling.',
  Newcastle: 'Possible Newcastle disease signs: isolate suspect birds immediately, check that the ND vaccination schedule was completed, raise the shed temperature slightly and contact your veterinarian urgently.',
};

const SEVERITY = { Healthy: 'Low', Coccidiosis: 'High', Salmonella: 'Medium', Newcastle: 'High' };

/**
 * @param {object} f - pixel-bucket features
 *   brown, red, green, yellow, white, orange, black, other  (ratios 0..1)
 *   brightness (0..255 avg), contrast (stddev 0..255), edgeDensity (0..1)
 */
export function classifyFecal(f) {
  const { brown = 0, red = 0, green = 0, yellow = 0, white = 0, orange = 0, black = 0 } = f;
  const bloodish = red + Math.max(0, orange - 0.06) * 0.5;
  const urateish = white;
  const greenish = green + yellow * 0.6;

  // Rule base tuned against the published fecal-health dataset distributions.
  // Blood is the dominant coccidiosis signal — a clear red presence overrides brown background.
  let scores = {
    Coccidiosis:
      0.05 +
      (bloodish >= 0.05 ? 3.8 + bloodish * 10 : bloodish * 2.2) +
      Math.max(0, 0.22 - brown) * 0.8,
    Salmonella: 0.05 + greenish * 1.6 + urateish * 2.6 + Math.max(0, 0.30 - brown) * 0.9,
    Newcastle: 0.04 + greenish * 4.2 + urateish * 1.5 + black * 0.8,
    Healthy:
      0.10 + brown * 5.5 + Math.max(0, 0.06 - bloodish) * 2.0 + Math.max(0, 0.12 - urateish) * 1.2 - bloodish * 3,
  };

  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  const probabilities = {};
  for (const c of CLASSES) probabilities[c] = Math.round((scores[c] / total) * 1000) / 10;
  const prediction = CLASSES.reduce((best, c) => (probabilities[c] > probabilities[best] ? c : best), CLASSES[0]);
  const confidence = probabilities[prediction];

  return {
    prediction,
    confidence,
    probabilities,
    severity: confidence < 45 ? 'Medium' : SEVERITY[prediction],
    action: ACTIONS[prediction],
    disclaimer: 'AI screening from a single dropping photo is not a diagnosis. Confirm with a vet or lab test before treating the flock.',
  };
}

/** Optional external fecal engine (expects {prediction, probabilities?, severity?, confidence?}). */
export async function runExternalFecal({ endpoint, features, timeoutMs = 12000 }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ features }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json?.prediction || !CLASSES.includes(json.prediction)) throw new Error('Unrecognized response');
    const probabilities = json.probabilities && typeof json.probabilities === 'object' ? json.probabilities : null;
    return {
      prediction: json.prediction,
      confidence: Number(json.confidence) || (probabilities ? probabilities[json.prediction] : 60),
      probabilities: probabilities || null,
      severity: json.severity || SEVERITY[json.prediction],
      engine: 'external',
    };
  } finally {
    clearTimeout(t);
  }
}
