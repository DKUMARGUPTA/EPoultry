import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

const MAX_SAMPLES = 20; // spec asks 3-5; accept up to 20 for better fits
const W_KG_MIN = 0.1;   // spec: every weighed bird must be > 0.1 kg
const W_KG_MAX = 10;    // sanity: no broiler weighs 10+ kg
const AREA_MAX = 5_000_000; // sanity cap on a photo-detected bird area (px)

/**
 * Teach Mode calibration (Phase 1 / audit C1).
 * POST { flockId, samples: [{ areaPx, weightKg }], refPixelsPerCm? }
 *
 * Fits W = k · areaPx^alpha by least squares on (log area, log weight):
 *   alpha = (n·Σ(logA·logW) − ΣlogA·ΣlogW) / (n·ΣlogA² − (ΣlogA)²)
 *   logK  = (ΣlogW − alpha·ΣlogA) / n          →  k = exp(logK)
 *   R²    = 1 − SSres / SStot
 * One calibration per flock (upsert on @@unique([flockId])). Until R² >= 0.7
 * the analyzer stays in demo mode — enforced by lib/engine.js analyzeWeight.
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rl = rateLimit(`calibrate:${user.farmId || user.id}`, LIMITS.calibrate.limit, LIMITS.calibrate.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'Calibration rate limit reached — please wait a moment.');

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  // Audit C3: the flock must belong to the caller's farm — opaque 404 otherwise.
  const { flock, res: flockRes } = await requireFlock(user, body.flockId);
  if (flockRes) return flockRes;

  const raw = Array.isArray(body.samples) ? body.samples : [];
  if (raw.length < 3) return Response.json({ error: 'At least 3 weighed birds are required (3-5 recommended)' }, { status: 400 });
  if (raw.length > MAX_SAMPLES) return Response.json({ error: `Too many samples — max ${MAX_SAMPLES}` }, { status: 400 });

  const samples = [];
  for (const s of raw) {
    const areaPx = Number(s?.areaPx);
    const weightKg = Number(s?.weightKg);
    if (!Number.isFinite(areaPx) || areaPx <= 0 || areaPx > AREA_MAX) {
      return Response.json({ error: 'Every sample needs a positive areaPx (the photo-detected bird area in pixels)' }, { status: 400 });
    }
    if (!Number.isFinite(weightKg) || weightKg < W_KG_MIN || weightKg > W_KG_MAX) {
      return Response.json({ error: `Every sample needs a real scale weight between ${W_KG_MIN} and ${W_KG_MAX} kg` }, { status: 400 });
    }
    samples.push({ areaPx, weightKg });
  }

  // --- log-log least squares fit ---
  const n = samples.length;
  const logA = samples.map((s) => Math.log(s.areaPx));
  const logW = samples.map((s) => Math.log(s.weightKg));
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const sumA = sum(logA);
  const sumW = sum(logW);
  const sumAA = sum(logA.map((x) => x * x));
  const sumAW = sum(logA.map((x, i) => x * logW[i]));

  const denom = n * sumAA - sumA * sumA;
  if (denom <= 1e-9) {
    return Response.json({ error: 'All bird areas are identical — no fit is possible. Enter birds of clearly different sizes.' }, { status: 400 });
  }
  const alpha = (n * sumAW - sumA * sumW) / denom;
  const logK = (sumW - alpha * sumA) / n;
  const k = Math.exp(logK);
  if (!(alpha > 0) || !Number.isFinite(k) || k <= 0) {
    return Response.json({ error: 'Fit is not physically valid (bigger birds must weigh more). Recheck the area/weight pairs.' }, { status: 400 });
  }

  const meanW = sumW / n;
  const ssRes = sum(logW.map((w, i) => (w - (logK + alpha * logA[i])) ** 2));
  const ssTot = sum(logW.map((w) => (w - meanW) ** 2));
  const rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  // Optional reference marker scale (px per cm) — validated lightly.
  let refPixelsPerCm = null;
  const refRaw = Number(body.refPixelsPerCm);
  if (Number.isFinite(refRaw) && refRaw > 0 && refRaw <= 1e6) refPixelsPerCm = refRaw;

  const data = {
    refPixelsPerCm,
    samples: JSON.stringify(samples),
    k,
    alpha,
    rSquared: Math.round(rSquared * 10000) / 10000,
    sampleCount: n,
  };
  await db.calibration.upsert({
    where: { flockId: flock.id },
    update: data,
    create: { flockId: flock.id, ...data },
  });

  await logActivity({
    farmId: flock.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'calibration.set',
    detail: `${flock.code} · ${n} birds · R² ${data.rSquared} · alpha ${Math.round(alpha * 1000) / 1000}`,
  });

  const calibrated = data.rSquared >= 0.7;
  return Response.json({
    ok: true,
    flockId: flock.id,
    k,
    alpha,
    rSquared: data.rSquared,
    sampleCount: n,
    status: calibrated ? 'calibrated' : 'demo',
    message: calibrated
      ? 'Flock calibrated — real kg weights are now shown for this flock.'
      : 'Calibration stored, but the fit is weak (R² < 0.7). Kg weights stay hidden — add more/better weighed samples.',
  });
}
