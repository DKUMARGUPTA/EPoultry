import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { checkScanQuota, featureEnabled } from '@/lib/plans';
import { classifyFecal, runExternalFecal } from '@/lib/fecal';
import { getSettings } from '@/lib/settings';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Poop Scan endpoint — fecal disease screening.
 * Body: { features: {brown, red, green, yellow, white, orange, black, brightness, contrast, edgeDensity}, flockId? }
 * Engine: configured external fecal endpoint (settings.aiFecalEndpoint) else builtin-fecal-v1.
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rl = rateLimit(`scan:${user.farmId || user.id}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'AI scan rate limit reached — please wait a moment.');

  if (user.farmId && !featureEnabled(user.plan, 'fecalAI')) {
    return Response.json({ error: 'Poop Scan is a Pro feature — upgrade your plan to use disease screening.', upgradeRequired: true }, { status: 402 });
  }
  const quotaRes = await checkScanQuota(user);
  if (quotaRes) return quotaRes;

  const body = await req.json().catch(() => null);
  if (!body?.features || typeof body.features !== 'object') {
    return Response.json({ error: 'features object is required' }, { status: 400 });
  }
  const flockId = body.flockId ? parseInt(body.flockId) : null;

  // Audit C3: flockId must belong to the caller's farm — opaque 404 otherwise.
  let flock = null;
  if (flockId) {
    const fr = await requireFlock(user, flockId);
    if (fr.res) return fr.res;
    flock = fr.flock;
  }

  const s = await getSettings(user.farmId ?? null);

  let result = null;
  const notes = [];
  if (s.aiFecalEndpoint) {
    try {
      const ext = await runExternalFecal({ endpoint: s.aiFecalEndpoint, features: body.features, timeoutMs: parseInt(s.aiTimeoutMs) || 12000 });
      if (ext.probabilities) {
        const total = Object.values(ext.probabilities).reduce((a, b) => a + Number(b) || 0, 0) || 1;
        for (const k of Object.keys(ext.probabilities)) ext.probabilities[k] = Math.round((ext.probabilities[k] / total) * 1000) / 10;
      }
      result = { ...ext, probabilities: ext.probabilities || {}, action: null, disclaimer: null };
    } catch (e) {
      notes.push(`External fecal engine failed (${e.message}) — used built-in screening.`);
    }
  }
  if (!result) {
    const base = classifyFecal(body.features);
    result = { ...base };
    if (notes.length) result.engine = 'builtin-fallback';
  }
  if (notes.length) result.notes = notes;
  result.saved = false;

  try {
    await db.diseaseScan.create({
      data: {
        farmId: flock?.farmId ?? user.farmId ?? null,
        flockId: flock ? flock.id : null,
        prediction: result.prediction,
        confidence: result.confidence,
        probabilities: JSON.stringify(result.probabilities),
        severity: result.severity,
        action: result.action,
        engine: result.engine || 'builtin-fecal-v1',
      },
    });
    result.saved = true;
    await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'scan.fecal', detail: `${result.prediction} (${result.confidence}%)` });
  } catch (e) {
    result.notes = [...(result.notes || []), `Could not save scan: ${e.message}`];
  }

  return Response.json(result);
}
