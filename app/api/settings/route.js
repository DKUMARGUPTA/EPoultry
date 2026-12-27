import { db } from '@/lib/db';
import { requireUser, hasRole } from '@/lib/auth';
import { getSettings, setSetting, SETTING_KEY_RULES } from '@/lib/settings';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const settings = await getSettings(user.farmId ?? null);
  // Audit F-17c: platform AI endpoint URLs (which may embed tokens) must not
  // reach farm roles — the UI hides the AI card, but the API echoed the values.
  if (!hasRole(user, 'SUPER_ADMIN')) {
    for (const k of Object.keys(settings)) {
      if (SETTING_KEY_RULES[k]?.superOnly) delete settings[k];
    }
  }
  return Response.json(settings);
}

/**
 * Phase 0 (audit C2/C6): writes are split by key class —
 *   • Platform AI keys (aiProvider/aiEndpoint/aiModel/aiTimeoutMs/aiFecal/aiAudio)
 *     → SUPER_ADMIN ONLY, stored globally, validated (http(s), no metadata/link-local).
 *   • Farm keys (farmLat/farmLon/farmCity) → FARM_ADMIN, stored per-farm.
 * Every AI endpoint value is validated AT SAVE TIME (previously it wasn't,
 * which turned any farm admin into an SSRF + cross-tenant exfiltration vector).
 */
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const attemptedPlatformKeys = Object.keys(body).filter((k) => SETTING_KEY_RULES[k]?.superOnly);
  if (attemptedPlatformKeys.length && !hasRole(user, 'SUPER_ADMIN')) {
    return Response.json(
      { error: 'AI engine settings are platform-level — only a platform administrator can change them.' },
      { status: 403 }
    );
  }
  // Audit F-06: farm keys from a farmless SUPER_ADMIN are SKIPPED, not rejected.
  // Previously the whole save 400'd, so the platform owner could never store
  // AI keys on a clean install (owner account has farmId = null by design).
  const farmKeys = Object.keys(body).filter((k) => !SETTING_KEY_RULES[k]?.superOnly);
  if (farmKeys.length && !user.farmId) {
    if (hasRole(user, 'SUPER_ADMIN')) {
      for (const k of farmKeys) delete body[k];
    } else {
      return Response.json({ error: 'Farm settings need a farm context — use the Admin Console for platform settings.' }, { status: 400 });
    }
  }

  const saved = [];
  for (const [key, rawValue] of Object.entries(body)) {
    if (!(key in SETTING_KEY_RULES)) continue; // silently ignore unknown keys (same allow-list as before)
    if (rawValue === undefined) continue;
    try {
      await setSetting({ key, value: rawValue, farmId: user.farmId ?? null });
      saved.push(key);
    } catch (e) {
      return Response.json({ error: e?.message || `Could not save ${key}`, key }, { status: e?.status || 500 });
    }
  }

  await logActivity({
    farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: 'settings.update', detail: saved.join(', ') || '(no changes)',
  });

  const settings = await getSettings(user.farmId ?? null);
  return Response.json(settings);
}
