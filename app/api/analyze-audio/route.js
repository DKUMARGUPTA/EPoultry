import { db } from '@/lib/db';
import { requireUser, requireFlock } from '@/lib/auth';
import { checkScanQuota, featureEnabled } from '@/lib/plans';
import { scoreAudio, runExternalAudio } from '@/lib/audio';
import { getSettings } from '@/lib/settings';
import { rateLimit, tooManyRequests, LIMITS } from '@/lib/rate-limit';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Audio health scan endpoint.
 * Body: { features: {durationSec, rms, rmsStd, peakRatio, peakRate, zcr, silenceRatio}, flockId? }
 * Engine: configured external audio endpoint (settings.aiAudioEndpoint) else builtin-audio-v1.
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rl = rateLimit(`scan:${user.farmId || user.id}`, LIMITS.scan.limit, LIMITS.scan.windowMs);
  if (!rl.allowed) return tooManyRequests(rl, 'AI scan rate limit reached — please wait a moment.');

  if (user.farmId && !featureEnabled(user.plan, 'audioAI')) {
    return Response.json({ error: 'Audio Health Scan is a Pro feature — upgrade your plan to use sound-based monitoring.', upgradeRequired: true }, { status: 402 });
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
  if (s.aiAudioEndpoint) {
    try {
      const ext = await runExternalAudio({ endpoint: s.aiAudioEndpoint, features: body.features, timeoutMs: parseInt(s.aiTimeoutMs) || 12000 });
      result = { ...ext, advice: null };
    } catch (e) {
      notes.push(`External audio engine failed (${e.message}) — used built-in scorer.`);
    }
  }
  if (!result) {
    result = scoreAudio(body.features);
    result.engine = notes.length ? 'builtin-fallback' : 'builtin-audio-v1';
  }
  if (notes.length) result.notes = notes;
  result.saved = false;

  try {
    await db.audioScan.create({
      data: {
        farmId: flock?.farmId ?? user.farmId ?? null,
        flockId: flock ? flock.id : null,
        stressScore: result.stressScore,
        alertLevel: result.alertLevel,
        stats: JSON.stringify(result.stats || {}),
        engine: result.engine || 'builtin-audio-v1',
      },
    });
    result.saved = true;
    await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'scan.audio', detail: `stress ${result.stressScore}/100 (${result.alertLevel})` });
  } catch (e) {
    result.notes = [...(result.notes || []), `Could not save scan: ${e.message}`];
  }

  return Response.json(result);
}
