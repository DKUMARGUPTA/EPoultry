// EPoultry — scan quality gate (v1).
//
// Provenance: pre-flight quality gating methodology (brightness / contrast /
// sharpness variance checks before inference) adopted from the industry-standard
// pattern documented in the roboflow/computer-vision-skills catalog
// (Apache-2.0, concepts only — no code or text reproduced). A garbage photo
// must never reach the analyzers: a dark, blurred or washed-out frame used to
// produce confident-looking but wrong weights and disease calls.
//
// Pure functions only (no DOM) so both the browser clients and Node tests use
// the exact same thresholds.

/**
 * Compute image statistics from RGBA pixel data (ImageData-like).
 * Returns { brightness (0..255), contrast (0..255 stddev), edgeDensity (0..1) }.
 * Works on any downscaled grid — clients pass their processing canvas.
 */
export function computeImageStats(data, w, h) {
  const n = w * h;
  if (!n || !data || data.length < n * 4) {
    return { brightness: 0, contrast: 0, edgeDensity: 0 };
  }
  const lum = new Float32Array(n);
  let sum = 0, sumSq = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[i] = L; sum += L; sumSq += L * L;
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  let edge = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = Math.abs(lum[i + 1] - lum[i - 1]);
      const gy = Math.abs(lum[i + w] - lum[i - w]);
      if (gx + gy > 32) edge++;
    }
  }
  return {
    brightness: Math.round(mean * 10) / 10,
    contrast: Math.round(std * 10) / 10,
    edgeDensity: Math.round((edge / n) * 10000) / 10000,
  };
}

/**
 * Decide whether a photo is fit for analysis.
 * @param stats  { brightness, contrast, edgeDensity, coverage?, blobCount? }
 * @param opts   { module: 'weight' | 'fecal' }
 * @returns { ok, score (0..100), issues: [{code, severity: 'block'|'warn', message}] }
 *   ok === false  → callers MUST abort the scan and show the messages.
 *   warn-only issues reduce the score but do not block.
 */
export function assessScanQuality(stats = {}, opts = {}) {
  const module = opts.module || 'weight';
  const issues = [];
  const brightness = Number(stats.brightness ?? 128);
  const contrast = Number(stats.contrast ?? 60);
  const edgeDensity = Number(stats.edgeDensity ?? 0.1);
  const coverage = Number(stats.coverage ?? 0);

  if (brightness < 55) {
    issues.push({ code: 'too_dark', severity: 'block', message: 'Photo is too dark. Turn on the shed lights or use the flash — birds and litter must be clearly visible.' });
  } else if (brightness > 238) {
    issues.push({ code: 'overexposed', severity: 'block', message: 'Photo is washed out by direct light/sun. Move out of glare and retake — colour and edges are burnt.' });
  } else if (brightness < 85) {
    issues.push({ code: 'dim', severity: 'warn', message: 'Lighting is dim — accuracy drops. Brighter light is recommended.' });
  }

  if (contrast < 18) {
    issues.push({ code: 'low_contrast', severity: 'block', message: 'Photo looks flat/hazy — subjects do not separate from the background. Retake with sharper focus or better light.' });
  } else if (contrast < 30) {
    issues.push({ code: 'soft_contrast', severity: 'warn', message: 'Low contrast — avoid dusty air and dirty lens for cleaner scans.' });
  }

  if (edgeDensity < 0.015) {
    issues.push({ code: 'blurry', severity: 'block', message: 'Photo is blurry or featureless. Hold steady, tap to focus, and keep the camera 1.5-2 m above the birds.' });
  } else if (edgeDensity < 0.04 && module === 'weight') {
    issues.push({ code: 'soft_focus', severity: 'warn', message: 'Focus looks soft — individual bird edges are weak, weights may drift.' });
  }

  if (module === 'weight' && coverage > 0.55) {
    issues.push({ code: 'overcrowded', severity: 'warn', message: 'Birds fill most of the frame — step back so birds are separated. Counts can drift in packed frames.' });
  }

  const blocks = issues.filter((i) => i.severity === 'block').length;
  const warns = issues.length - blocks;
  const score = Math.max(0, Math.min(100, 100 - blocks * 35 - warns * 12));
  return { ok: blocks === 0, score, issues };
}
