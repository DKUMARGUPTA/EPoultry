// TaulCam — plans & quotas.
import { db } from '@/lib/db';

// POLICY (beta): every module is FREE for all farms while the product is in development.
// The paid-tier infrastructure is kept intact so that a Free-vs-Pro split can be
// switched on later without touching business code — only this file changes.

export const BETA_FREE = true;

export const PLANS = {
  FREE: {
    key: 'FREE', name: 'Beta Free', priceInr: 0, tagline: 'Everything unlocked during beta',
    maxFlocks: 100, maxSheds: 100, maxScansPerMonth: 100000,
    features: { weightAI: true, fecalAI: true, audioAI: true, breedAI: true, eggModule: true, inventoryModule: true, accountingModule: true, externalEngine: true, teamMembers: 25, pdfReports: true },
  },
  PRO: {
    key: 'PRO', name: 'Pro (planned)', priceInr: 1499, tagline: 'Will add premium analytics at launch — same modules today',
    maxFlocks: 100, maxSheds: 100, maxScansPerMonth: 100000,
    features: { weightAI: true, fecalAI: true, audioAI: true, breedAI: true, eggModule: true, inventoryModule: true, accountingModule: true, externalEngine: true, teamMembers: 25, pdfReports: true },
  },
  ENTERPRISE: {
    key: 'ENTERPRISE', name: 'Enterprise (planned)', priceInr: 4999, tagline: 'Multi-farm groups, API & private models at launch',
    maxFlocks: 100, maxSheds: 100, maxScansPerMonth: 100000,
    features: { weightAI: true, fecalAI: true, audioAI: true, breedAI: true, eggModule: true, inventoryModule: true, accountingModule: true, externalEngine: true, teamMembers: 25, pdfReports: true },
  },
};

export function planOf(key) {
  return PLANS[key] || PLANS.FREE;
}

export function featureEnabled(farmPlan, feature) {
  return BETA_FREE || !!planOf(farmPlan).features[feature];
}

export function planLimits(planKey) {
  const p = planOf(planKey);
  return { maxFlocks: p.maxFlocks, maxSheds: p.maxSheds, maxScansPerMonth: p.maxScansPerMonth, features: p.features };
}

/** How many AI scans (weight + fecal + audio) has this farm used this calendar month? */
export async function monthlyScanCount(farmId) {
  if (!farmId) return 0;
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const [weight, fecal, audio] = await Promise.all([
    db.analysisResult.count({ where: { flock: { farmId }, createdAt: { gte: monthStart } } }),
    db.diseaseScan.count({ where: { farmId, createdAt: { gte: monthStart } } }),
    db.audioScan.count({ where: { farmId, createdAt: { gte: monthStart } } }),
  ]);
  return weight + fecal + audio;
}

/**
 * Quota guard for AI endpoints. Returns a Response on failure, null when allowed.
 * During beta every scan is free — guard kept for the future paid switch.
 */
export async function checkScanQuota(user) {
  if (BETA_FREE) return null;
  if (!user?.farmId) return null;
  const farm = await db.farm.findUnique({ where: { id: user.farmId } });
  const plan = planOf(farm?.plan);
  const used = await monthlyScanCount(user.farmId);
  if (used >= plan.maxScansPerMonth) {
    return Response.json(
      { error: `Monthly scan limit reached (${plan.maxScansPerMonth} on the ${plan.name} plan). Upgrade to continue scanning.`, upgradeRequired: true },
      { status: 402 }
    );
  }
  return null;
}

/** Limit guard for creating flocks/sheds. Returns a Response on failure. */
export async function checkCreateLimit(user, kind) {
  if (BETA_FREE) return null;
  if (!user?.farmId) return null;
  const farm = await db.farm.findUnique({ where: { id: user.farmId } });
  const plan = planOf(farm?.plan);
  const count = kind === 'flock' ? await db.flock.count({ where: { farmId: user.farmId } }) : await db.shed.count({ where: { farmId: user.farmId } });
  const max = kind === 'flock' ? plan.maxFlocks : plan.maxSheds;
  if (count >= max) {
    return Response.json(
      { error: `${plan.name} plan allows ${max} ${kind}${max === 1 ? '' : 's'}.`, upgradeRequired: true },
      { status: 402 }
    );
  }
  return null;
}
