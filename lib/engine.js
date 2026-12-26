// ---------------------------------------------------------------------------
// TaulCam AI Engine v2 — unified analysis payload
//
// Three engine states, one output schema:
//   1. calibrated-teach-v1 : per-flock Teach Mode calibration — the flock's
//      own W = k · areaPx^alpha fit from 3-5 manually weighed birds. Real kg.
//   2. builtin-demo-v1     : physics-informed client canvas CV (blob areas ->
//      relative bird sizes). Bird counts + relative uniformity ONLY — no kg
//      numbers until the flock is calibrated (audit C1: no fake weights).
//   3. external (YOLO / Roboflow / custom FastAPI on your Oracle VPS):
//      POST { image, mimeType, params } -> { birds: [{ bbox, weight_kg }] }.
//      Any failure times out gracefully and falls back to the built-in engine.
//
// Demo/calibrated gating engages only when a `calibration` argument is
// supplied (the /api/analyze route always supplies it). Direct engine callers
// (CV baseline pins, LOFO validation, blob-split tests) keep the legacy
// builtin-heuristic-v2 behavior: breed-curve-anchored relative weights.
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => Math.round(v * 100) / 100;

/** Teach Mode gate: below this R² the per-flock fit is too noisy to trust. */
export const CALIBRATION_MIN_R2 = 0.7;

// Sanity bounds for calibrated per-bird weights (mirrors the /api/analyses clamps).
const W_KG_MIN = 0.05;
const W_KG_MAX = 10;

export function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function stdDev(arr) {
  if (arr.length < 2) return 0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / (arr.length - 1));
}

/**
 * Is this calibration row trustworthy enough to show real kg numbers?
 * A calibration counts only when k/alpha/R² are sane numbers and R² clears
 * the Teach Mode gate (0.7).
 */
export function calibrationIsValid(calibrationData) {
  if (!calibrationData || typeof calibrationData !== 'object') return false;
  const k = Number(calibrationData.k);
  const alpha = Number(calibrationData.alpha);
  const rSq = Number(calibrationData.rSquared);
  return (
    Number.isFinite(k) && k > 0 &&
    Number.isFinite(alpha) && alpha > 0 &&
    Number.isFinite(rSq) && rSq >= CALIBRATION_MIN_R2
  );
}

/**
 * Built-in heuristic engine.
 * blobs: [{ cx, cy, area, x, y, w, h }] (client canvas pixels)
 *
 * Teach Mode (calibration argument supplied by /api/analyze):
 *   - valid calibration  -> calibrated-teach-v1, real kg from the flock's fit
 *   - no/weak calibration -> builtin-demo-v1, counts + uniformity only, no kg
 */
export function builtinAnalyze(opts = {}) {
  const { blobs = [], coverage = 0, expectedKg = 1.25, calibration, flockId = null } = opts;
  const teachMode = opts.calibration !== undefined; // route always passes it; engine pins don't
  const calibrated = teachMode && calibrationIsValid(calibration);
  const notes = [];

  if (!blobs.length) {
    if (teachMode) {
      return {
        engine: calibrated ? 'calibrated-teach-v1' : 'builtin-demo-v1',
        status: calibrated ? 'calibrated' : 'demo',
        showKg: calibrated,
        ...(calibrated ? {} : { message: 'Calibration required. Weigh 3-5 birds first.' }),
        flockId: flockId ?? null,
        confidence: 'low',
        count: 0, birdCount: 0,
        avgWeight: null, minWeight: null, maxWeight: null,
        uniformity: null, cvPercent: null,
        smallCount: 0, criticalCount: 0,
        riskLevel: 'Unknown', birds: [],
        notes: ['No bird-like regions detected. Use a brighter, top-down photo with good contrast between birds and litter.'],
      };
    }
    return {
      engine: 'builtin-heuristic-v2',
      confidence: 'low',
      count: 0, avgWeight: null, minWeight: null, maxWeight: null,
      uniformity: null, cvPercent: null, smallCount: 0, criticalCount: 0,
      riskLevel: 'Unknown', birds: [],
      notes: ['No bird-like regions detected. Use a brighter, top-down photo with good contrast between birds and litter.'],
    };
  }

  const areas = blobs.map((b) => b.area);
  const medianArea = median(areas);

  // Split large merged blobs into virtual birds — geometry-aware (v2).
  // Provenance: geometry + fill-ratio merging heuristic inspired by standard
  // instance-splitting practice (SAHI-style tiling/splitting concept documented
  // in the roboflow/computer-vision-skills catalog, Apache-2.0 — concepts only).
  // A blob with a large area ratio vs the flock median can be either (a) real
  // merged/overlapping birds or (b) one close-up bird. Shape decides:
  //   merged clusters leave bounding-box gaps  → low fill ratio (area / w·h)
  //   and elongated boxes (side-by-side / stacked), while a single close-up
  //   bird keeps a tight bird-like silhouette (high fill, moderate aspect).
  const birds = [];
  let mergedBlobs = 0;
  let singleLarge = 0;
  for (const b of blobs) {
    const ratio = b.area / medianArea;
    let units = 1;
    let merged = false;
    if (ratio >= 1.6) {
      const bw = Math.max(1, b.w || 1);
      const bh = Math.max(1, b.h || 1);
      const aspect = Math.max(bw, bh) / Math.min(bw, bh);
      const fill = b.area / (bw * bh); // 0..1 — how much of the tight bbox the blob fills
      // Side-by-side/stacked pairs fill ~0.4-0.7 of the bbox; a lone roundish
      // bird fills ~0.75+. Extreme area dominance (>=2.6x median) is treated
      // as a cluster regardless — a single bird 2.6x the flock median is rare.
      merged = (fill <= 0.72 && (aspect >= 1.35 || ratio >= 2.4)) || ratio >= 2.6;
      if (merged) { units = Math.max(1, Math.round(ratio)); mergedBlobs++; }
      else singleLarge++;
    }
    const unitArea = b.area / units;
    const wide = (b.w || 0) >= (b.h || 0);
    for (let u = 0; u < units && birds.length < 150; u++) {
      // weight ~ (linear size)^3, area ~ size^2  =>  weight ~ area^1.5
      const w = expectedKg * clamp(Math.pow(unitArea / medianArea, 1.5), 0.45, 1.9);
      // Distribute virtual birds along the split axis so the overlay shows
      // real positions instead of stacking every unit on one centroid.
      const cx = merged && units > 1
        ? (wide ? b.x + ((u + 0.5) * b.w) / units : b.cx)
        : b.cx;
      const cy = merged && units > 1
        ? (wide ? b.cy : b.y + ((u + 0.5) * b.h) / units)
        : b.cy;
      birds.push({ id: '', weight: r2(w), status: 'normal', areaPx: Math.round(unitArea), cx, cy });
    }
  }
  birds.forEach((b, i) => { b.id = 'B' + String(i + 1).padStart(3, '0'); });

  const confidence = blobs.length >= 12 ? 'high' : blobs.length >= 5 ? 'medium' : 'low';
  if (confidence === 'low') notes.push(`Only ${blobs.length} distinct regions detected — individual size readings are not reliable. Uniformity shown is indicative only.`);
  if (confidence === 'medium') notes.push('Moderate segmentation. Avoid heavily overlapping birds in photos for better accuracy.');
  if (mergedBlobs > 0) notes.push(`${mergedBlobs} large region(s) treated as merged/overlapping birds and split by area and shape.`);
  if (singleLarge > 0) notes.push(`${singleLarge} large region(s) kept as single birds (bird-shaped silhouette — likely a close-up, not a cluster).`);
  if (coverage > 0.55) notes.push('Very high bird coverage in frame — photo may be overcrowded; counts can drift.');

  // --- Teach Mode gating (audit C1): no fake kg without a valid calibration ---
  if (teachMode && !calibrated) {
    // Demo mode: keep the area distribution's uniformity/risk signal, but hide
    // every kg number — the breed-curve-anchored weights above stay internal.
    const metrics = summarizeBirds(birds, expectedKg);
    notes.push('Demo mode — bird counts and relative size uniformity only. Weigh 3-5 birds (Teach Mode) to unlock real kg readings for this flock.');
    return {
      engine: 'builtin-demo-v1',
      status: 'demo',
      showKg: false,
      message: 'Calibration required. Weigh 3-5 birds first.',
      flockId: flockId ?? null,
      confidence,
      ...metrics,
      birdCount: metrics.count,
      avgWeight: null, minWeight: null, maxWeight: null,
      birds: birds.map((b) => ({ ...b, weight: null })),
      notes,
    };
  }

  if (teachMode && calibrated) {
    // Calibrated Teach Mode: the flock's own fit produces real kg readings.
    const { k, alpha } = calibration;
    const rSq = Number(calibration.rSquared);
    let clamped = 0;
    for (const b of birds) {
      const raw = Number(k) * Math.pow(b.areaPx, Number(alpha));
      const w = clamp(raw, W_KG_MIN, W_KG_MAX);
      if (w !== raw) clamped++;
      b.weight = r2(w);
      b.confidence = Math.round(rSq * 1000) / 1000;
    }

    // Small/critical bands: against the breed curve when known, else sample-relative.
    const weights = birds.map((b) => b.weight);
    const ref = expectedKg || weights.reduce((a, b) => a + b, 0) / weights.length;
    for (const b of birds) {
      if (b.weight < ref * 0.70) b.status = 'critical';
      else if (b.weight < ref * 0.85) b.status = 'small';
    }

    const metrics = summarizeBirds(birds, expectedKg);
    if (clamped > 0) notes.push(`${clamped} bird(s) hit the sanity weight bounds (${W_KG_MIN}-${W_KG_MAX} kg) — check the calibration samples.`);
    notes.push(`Teach Mode calibrated weights (R² ${Math.round(rSq * 1000) / 1000}). Confirm with manual sample weighing before harvest.`);

    return {
      engine: 'calibrated-teach-v1',
      status: 'calibrated',
      showKg: true,
      flockId: flockId ?? null,
      confidence,
      ...metrics,
      birdCount: metrics.count,
      rSquared: Math.round(rSq * 1000) / 1000,
      k: Number(k),
      alpha: Number(alpha),
      sampleCount: Number(calibration.sampleCount) || null,
      birds,
      notes,
    };
  }

  // --- Legacy mode: breed-curve-anchored relative weights (engine pins, LOFO) ---
  for (const b of birds) {
    if (b.weight < expectedKg * 0.70) b.status = 'critical';
    else if (b.weight < expectedKg * 0.85) b.status = 'small';
  }

  const metrics = summarizeBirds(birds, expectedKg);

  notes.push('Area-based estimate (±10-15%). Confirm with manual sample weighing before harvest.');

  return {
    engine: 'builtin-heuristic-v2',
    confidence,
    ...metrics,
    birds,
    notes,
  };
}

/** Shared metric computation over a labelled bird list. */
export function summarizeBirds(birds, expectedKg) {
  const weights = birds.map((b) => b.weight);
  const avg = weights.reduce((a, b) => a + b, 0) / weights.length;
  const sd = stdDev(weights);
  const within = weights.filter((w) => Math.abs(w - avg) <= avg * 0.10).length;
  const uniformity = r2((within / weights.length) * 100);
  const cv = r2((sd / avg) * 100);
  const smallCount = birds.filter((b) => b.status === 'small').length;
  const criticalCount = birds.filter((b) => b.status === 'critical').length;
  const smallRatio = (smallCount + criticalCount) / birds.length;
  const riskLevel = smallRatio > 0.2 ? 'High' : smallRatio > 0.1 ? 'Medium' : 'Low';
  return {
    count: birds.length,
    avgWeight: r2(avg),
    minWeight: r2(Math.min(...weights)),
    maxWeight: r2(Math.max(...weights)),
    uniformity,
    cvPercent: cv,
    smallCount,
    criticalCount,
    riskLevel,
  };
}

export function buildRecommendations({ uniformity, riskLevel, avgWeight, expectedKg }) {
  const recs = [];
  if (uniformity == null) {
    recs.push('Uniformity could not be measured — retake the photo from higher up with individual birds visible.');
  } else if (uniformity < 80) {
    recs.push(`Uniformity is low (${uniformity}%). Check feed distribution points, waterer spacing and ventilation evenness.`);
  } else {
    recs.push(`Good uniformity (${uniformity}%). Maintain the current feed, water and ventilation program.`);
  }

  if (riskLevel === 'High') {
    recs.push('High underweight ratio. Isolate and ring-feed the smallest birds and have a vet check for disease pressure.');
  } else if (riskLevel === 'Medium') {
    recs.push('Monitor underweight birds closely — verify every bird has equal feed and water access.');
  } else {
    recs.push('Low mortality risk profile. Continue the standard management program.');
  }

  if (avgWeight != null && expectedKg) {
    if (avgWeight < expectedKg * 0.9) {
      recs.push(`Average weight ${avgWeight} kg is below the ${expectedKg} kg target — review feed formulation, quantity and intake records.`);
    } else if (avgWeight > expectedKg * 1.1) {
      recs.push(`Average weight ${avgWeight} kg is above target — watch for leg problems and ascites; review the growth plan.`);
    } else {
      recs.push(`Weight is on target (${avgWeight} kg vs ${expectedKg} kg). Proceed with the standard growth plan.`);
    }
  }
  return recs;
}

/** Tolerant normalizer for external YOLO/FastAPI/Roboflow-style responses. */
export function normalizeExternal(json, expectedKg) {
  const notes = [];
  let birds = [];
  if (Array.isArray(json?.birds) && json.birds.length) {
    const areas = json.birds.map((b) => {
      const bb = b.bbox || b.box || [];
      return bb.length >= 4 ? Math.abs(bb[2] - bb[0]) * Math.abs(bb[3] - bb[1]) : 0;
    });
    const med = median(areas.filter((a) => a > 0)) || 1;
    for (const b of json.birds) {
      const bb = b.bbox || b.box || [];
      const area = areas[json.birds.indexOf(b)] || med;
      let w = b.weight_kg ?? b.weightKg ?? b.weight;
      if (w == null) w = expectedKg * clamp(Math.pow(area / med, 1.5), 0.45, 1.9);
      birds.push({ id: '', weight: r2(w), status: 'normal', cx: bb.length >= 4 ? (bb[0] + bb[2]) / 2 : null, cy: bb.length >= 4 ? (bb[1] + bb[3]) / 2 : null, bbox: bb });
    }
  } else if (json?.count != null && (json.avg_kg != null || json.avgKg != null)) {
    const avg = json.avg_kg ?? json.avgKg;
    notes.push('External engine returned a summary only (no per-bird boxes).');
    return { count: json.count, avgWeight: r2(avg), minWeight: json.min_kg ?? null, maxWeight: json.max_kg ?? null, uniformity: json.uniformity ?? null, birds: [], summaryOnly: true };
  } else {
    return null;
  }
  birds.forEach((b, i) => { b.id = 'B' + String(i + 1).padStart(3, '0'); });
  for (const b of birds) {
    if (b.weight < expectedKg * 0.70) b.status = 'critical';
    else if (b.weight < expectedKg * 0.85) b.status = 'small';
  }
  const metrics = summarizeBirds(birds, expectedKg);
  return {
    engine: 'external',
    confidence: 'high',
    ...metrics,
    birds,
    notes,
  };
}

/** Call the user's external engine; returns parsed JSON or throws. */
export async function runExternal({ endpoint, imageBase64, mimeType = 'image/jpeg', params, timeoutMs = 15000 }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageBase64, mimeType, params }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`Engine responded HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}
