// ---------------------------------------------------------------------------
// TaulCam — settings service (Phase 0 fix for audit C2 + C6).
//
// Before: AppSetting was a single GLOBAL key/value table with no farmId — any
// farm admin could overwrite platform-wide AI endpoints (settings POST), which
// then received every farm's scan payloads (cross-tenant exfiltration + SSRF).
//
// Now:
//   • AppSetting rows are farm-scoped (farmId) or global (farmId = null).
//   • AI engine keys are PLATFORM keys: written by SUPER_ADMIN only.
//   • Farm keys (location) are per-farm, written by FARM_ADMIN.
//   • getSettings(farmId) merges global + farm rows (farm overrides global).
//   • One shared URL validator guards every AI endpoint value at SAVE time
//     (the /api/settings/test route shares the same policy).
// ---------------------------------------------------------------------------

import { db } from '@/lib/db';

/** Platform-level keys — only SUPER_ADMIN may write these. */
export const PLATFORM_SETTING_KEYS = ['aiProvider', 'aiEndpoint', 'aiModel', 'aiTimeoutMs', 'aiFecalEndpoint', 'aiAudioEndpoint'];

/** Per-farm keys — FARM_ADMIN may write these for their own farm. */
export const FARM_SETTING_KEYS = ['farmLat', 'farmLon', 'farmCity'];

/** Every key the settings API accepts, with length caps. */
export const SETTING_KEY_RULES = {
  aiProvider: { cap: 20, superOnly: true },
  aiEndpoint: { cap: 500, superOnly: true, isUrl: true },
  aiModel: { cap: 120, superOnly: true },
  aiTimeoutMs: { cap: 12, superOnly: true, isInt: true },
  aiFecalEndpoint: { cap: 500, superOnly: true, isUrl: true },
  aiAudioEndpoint: { cap: 500, superOnly: true, isUrl: true },
  farmLat: { cap: 20, superOnly: false, isCoord: 'lat' },
  farmLon: { cap: 20, superOnly: false, isCoord: 'lon' },
  farmCity: { cap: 120, superOnly: false },
};

/**
 * Validate an AI endpoint URL. Policy matches /api/settings/test:
 * must be http(s); cloud metadata / link-local / unspecified targets are
 * always blocked. Loopback & LAN are allowed — self-hosted inference engines
 * (e.g. the bundled engine-service on 127.0.0.1) are a supported setup and
 * only platform admins can save platform keys.
 */
export function isAllowedEndpointUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (host === 'metadata.google.internal' || host === '169.254.169.254') return false;
  if (host === '0.0.0.0' || host === '::' || host === '::1' || host === '[::]') return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 169 && b === 254) return false; // link-local (cloud metadata range)
    if (a === 0) return false; // 0.0.0.0/8
    return true;
  }
  return true; // regular domain, loopback or LAN host — admin-gated, allowed
}

function validValue(key, value) {
  const rule = SETTING_KEY_RULES[key];
  if (!rule) return { ok: false, error: 'Unknown setting key' };
  const v = String(value ?? '').trim();
  if (!v.length) return { ok: true, value: '' }; // empty clears the setting
  if (v.length > rule.cap) return { ok: false, error: `${key} is too long (max ${rule.cap} chars)` };
  if (rule.isUrl && !isAllowedEndpointUrl(v)) {
    return { ok: false, error: `${key} must be a valid http(s) URL (cloud-metadata and link-local targets are blocked)` };
  }
  if (rule.isInt) {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 1000 || n > 120000) return { ok: false, error: `${key} must be between 1000 and 120000 ms` };
    return { ok: true, value: String(n) };
  }
  if (rule.isCoord) {
    const n = Number(v);
    const lim = rule.isCoord === 'lat' ? 90 : 180;
    if (!Number.isFinite(n) || Math.abs(n) > lim) {
      return { ok: false, error: `${key} must be a valid coordinate (|value| ≤ ${lim})` };
    }
    return { ok: true, value: String(n) };
  }
  return { ok: true, value: v };
}

/**
 * Load settings merged for one farm: global rows first, then the farm's own
 * rows on top. farmId may be null (super admin / no farm context).
 */
export async function getSettings(farmId = null) {
  const rows = await db.appSetting.findMany({
    where: farmId == null ? { farmId: null } : { OR: [{ farmId: null }, { farmId }] },
  });
  const merged = {};
  for (const row of rows) {
    if (row.farmId === null) merged[row.key] = row.value;
  }
  if (farmId != null) {
    for (const row of rows) {
      if (row.farmId === farmId) merged[row.key] = row.value;
    }
  }
  return merged;
}

/**
 * Write one setting. farm-scoped when farmId is given and the key is a farm
 * key; platform keys are always global (farmId = null) regardless.
 * Avoids Prisma upsert (compound-unique + NULL farmId is unreliable on SQLite)
 * via findFirst → update/create with a P2002 retry.
 */
export async function setSetting({ key, value, farmId = null }) {
  const rule = SETTING_KEY_RULES[key];
  if (!rule) throw new Error(`Unknown setting key: ${key}`);
  const checked = validValue(key, value);
  if (!checked.ok) {
    const err = new Error(checked.error);
    err.status = 400;
    throw err;
  }
  const scopedFarmId = rule.superOnly ? null : farmId;
  const where = { key: key, farmId: scopedFarmId };
  const existing = await db.appSetting.findFirst({ where });
  try {
    if (existing) {
      if (checked.value === '') return db.appSetting.delete({ where: { id: existing.id } });
      return db.appSetting.update({ where: { id: existing.id }, data: { value: checked.value } });
    }
    return db.appSetting.create({ data: { key, value: checked.value, farmId: scopedFarmId } });
  } catch (e) {
    if (e?.code === 'P2002') {
      // Lost a create race — convert to update on the winning row.
      const winner = await db.appSetting.findFirst({ where });
      if (winner) return db.appSetting.update({ where: { id: winner.id }, data: { value: checked.value } });
    }
    throw e;
  }
}
