import { db } from '@/lib/db';
import { getExpectedWeight } from '@/lib/growth';
import { builtinAnalyze, buildRecommendations, normalizeExternal, runExternal } from '@/lib/engine';
import { requireUser, requireFlock } from '@/lib/auth';
import { getSettings } from '@/lib/settings';
import { checkScanQuota } from '@/lib/plans';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Unified analysis endpoint.
 * Body: { imageBase64?, mimeType?, blobs?, coverage?, params: { breed, age, flockId? } }
 * Engine resolution: Settings -> external endpoint (YOLO/FastAPI/Roboflow) with
 * graceful fallback to the built-in heuristic engine.
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rl = rateLimit(`scan:${user.farmId || user.id}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'AI scan rate limit reached — please wait a moment.');
  const quotaRes = await checkScanQuota(user);
  if (quotaRes) return quotaRes;

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { imageBase64, mimeType = 'image/jpeg', blobs = [], coverage = 0, params = {} } = body;
  // Audit SEC-04: bound request size — App Router has no default body limit and
  // a multi-GB base64 string spikes the heap before any validation runs.
  const contentLen = parseInt(req.headers.get('content-length')) || 0;
  if (contentLen > 12 * 1024 * 1024 || (imageBase64 && String(imageBase64).length > 10 * 1024 * 1024)) {
    return Response.json({ error: 'Image too large — keep uploads under ~10 MB' }, { status: 413 });
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    return Response.json({ error: 'Unsupported image type — use JPEG, PNG or WebP' }, { status: 400 });
  }
  const breed = params.breed || 'Cobb430Y';
  const age = parseInt(params.age) || 25;
  const expected = getExpectedWeight(breed, age).mixed;

  // Audit C3: a client-supplied flockId must belong to the caller's farm —
  // opaque 404 before any engine work or persistence (no existence leak).
  let flock = null;
  if (params.flockId) {
    const fr = await requireFlock(user, params.flockId);
    if (fr.res) return fr.res;
    flock = fr.flock;
  }

  const s = await getSettings(user.farmId ?? null);

  // Teach Mode (Phase 1 / audit C1): a client-supplied flockId that belongs to
  // the caller's farm carries the flock's own calibration — fetched BEFORE any
  // engine work so the built-in engine can switch between demo and calibrated
  // modes (lib/engine.js analyzeWeight).
  const calibration = flock ? await db.calibration.findUnique({ where: { flockId: flock.id } }) : null;

  let payload = null;
  const notes = [];

  // --- 1. Try the configured external engine (YOLO VPS / Roboflow / custom) ---
  if (s.aiProvider === 'external' && s.aiEndpoint && imageBase64) {
    try {
      const json = await runExternal({
        endpoint: s.aiEndpoint,
        imageBase64,
        mimeType,
        params: { breed, age, expectedKg: expected },
        timeoutMs: parseInt(s.aiTimeoutMs) || 15000,
      });
      const norm = normalizeExternal(json, expected);
      if (norm && (norm.birds?.length || norm.count)) {
        payload = norm;
        if (norm.summaryOnly) {
          payload.engine = 'external';
          payload.confidence = 'medium';
          payload.riskLevel = payload.uniformity != null && payload.uniformity < 80 ? 'High' : 'Medium';
          payload.notes = notes;
        }
      } else {
        notes.push('External engine returned no usable detections — used built-in engine.');
      }
    } catch (e) {
      notes.push(`External engine failed (${e.message}) — fell back to built-in engine.`);
    }
  } else if (s.aiProvider === 'external' && !imageBase64) {
    notes.push('External engine selected but no image was sent — used built-in engine.');
  }

  // --- 2. Built-in engine (demo mode / Teach Mode calibrated weights) ---
  if (!payload) {
    payload = builtinAnalyze({ blobs, coverage, expectedKg: expected, calibration, flockId: flock?.id ?? null });
    payload.engine = notes.length && s.aiProvider === 'external' ? 'builtin-fallback' : payload.engine;
  }
  if (notes.length) payload.notes = [...notes, ...(payload.notes || [])];

  payload.expectedKg = expected;
  payload.recommendations = buildRecommendations({
    uniformity: payload.uniformity,
    riskLevel: payload.riskLevel,
    avgWeight: payload.avgWeight,
    expectedKg: expected,
  });

  // --- 3. Persist when a flock context is provided (tenancy-checked above) ---
  // Teach Mode: demo-mode scans carry NO real weights — persisting them would
  // write avgWeight-0 rows and poison weight trends, so nothing is recorded
  // until the flock is calibrated (or an external engine produced weights).
  if (flock && payload.count > 0 && payload.showKg !== false) {
    try {
      await db.analysisResult.create({
        data: {
          flockId: flock.id,
          birdCount: payload.count,
          avgWeight: payload.avgWeight ?? 0,
          minWeight: payload.minWeight ?? 0,
          maxWeight: payload.maxWeight ?? 0,
          uniformity: payload.uniformity ?? 0,
          cvPercent: payload.cvPercent ?? 0,
          smallCount: payload.smallCount ?? 0,
          riskLevel: payload.riskLevel ?? 'Unknown',
          engine: payload.engine,
          recommendations: JSON.stringify(payload.recommendations),
          // audit DB-09: cap the persisted per-bird JSON (mirrors /api/analyses)
          birdDetails: JSON.stringify((payload.birds || []).slice(0, 200)),
          // audit DB-06: denormalized farmId keeps results reachable after flock delete
          farmId: flock.farmId ?? null,
        },
      });
      payload.saved = true;
      await logActivity({ farmId: flock.farmId ?? user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'scan.weight', detail: `${flock.code} · ${payload.count} birds · avg ${payload.avgWeight} kg (R² ${payload.rSquared ?? '—'})` });
    } catch (e) {
      payload.saved = false;
      payload.notes = [...(payload.notes || []), `Could not save result: ${e.message}`];
    }
  } else if (flock && payload.count > 0) {
    payload.saved = false;
    payload.notes = [...(payload.notes || []), 'Demo scan not recorded — calibrate this flock (weigh 3-5 birds) to start recording results.'];
  }

  return Response.json(payload);
}
