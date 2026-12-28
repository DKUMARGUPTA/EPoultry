// TaulCam ERP — reorder-alert engine. Owner decision (2026-12-28): alerts NOW.
// This module is PURE and fixture-tested today; Phase B wires it to StockLot
// rows + a UI badge the moment those tables exist (skills/inventory/SKILL.md).
// Units: everything is "base units per itemCode" (kg for FEED, doses for
// MEDICINE/VACCINE, eggs for EGG) — this engine is unit-agnostic by design.
//
// Discipline rules it enforces (skills/_shared/gotchas.md):
//   - absent usage data is NOT zero usage → NO_DATA/DEAD states, never "OK"
//   - suggested quantities are advisory; nothing is ordered without a human

const URGENCY_RANK = { CRITICAL: 0, LOW: 1, OK: 2, DEAD: 3, NO_DATA: 4 };

function daysBetween(a, b) {
  return Math.floor((b.getTime() - a.getTime()) / 86400000);
}

// lots: [{itemCode, kind?, qtyOnHandBase, unit?, expiry? (Date|null), lotCode?}]
// usageByItem: { [itemCode]: [{date (Date), qtyUsedBase (number)}] }
// config: { leadTimeDays, safetyDays, targetDays, lookbackDays, minOrderQty, expiryWarnDays }
export function analyzeReorder({ lots, usageByItem = {}, today = new Date(), config = {} }) {
  if (!Array.isArray(lots)) throw new TypeError('analyzeReorder: lots must be an array');
  const cfg = { leadTimeDays: 7, safetyDays: 3, targetDays: 21, lookbackDays: 28, minOrderQty: 1, expiryWarnDays: 30, ...config };
  const items = new Map();

  for (const lot of lots) {
    if (!lot.itemCode) throw new TypeError('analyzeReorder: every lot needs an itemCode');
    const cur =
      items.get(lot.itemCode) ||
      { itemCode: lot.itemCode, kind: lot.kind ?? null, unit: lot.unit ?? null, qtyOnHandBase: 0, expirySoon: [], hasLots: false };
    cur.hasLots = true;
    cur.qtyOnHandBase += Number(lot.qtyOnHandBase) || 0;
    if (cur.kind == null && lot.kind) cur.kind = lot.kind;
    if (cur.unit == null && lot.unit) cur.unit = lot.unit;
    if (lot.expiry) {
      const dte = daysBetween(today, new Date(lot.expiry));
      if (dte <= cfg.expiryWarnDays) cur.expirySoon.push({ lotCode: lot.lotCode ?? null, daysToExpiry: dte });
    }
    items.set(lot.itemCode, cur);
  }

  const out = [];
  for (const it of items.values()) {
    const series = (usageByItem[it.itemCode] || []).filter((u) => daysBetween(new Date(u.date), today) >= 0 && daysBetween(new Date(u.date), today) <= cfg.lookbackDays);
    const totalUsed = series.reduce((a, u) => a + (Number(u.qtyUsedBase) || 0), 0);
    const avgDailyUse = series.length > 0 ? totalUsed / cfg.lookbackDays : 0; // window-average, not active-day average — sparse logging under-alerts, never over-alerts
    const reorderPointBase = avgDailyUse * (cfg.leadTimeDays + cfg.safetyDays);
    const daysCover = avgDailyUse > 0 ? it.qtyOnHandBase / avgDailyUse : Infinity;
    let urgency;
    let suggestedQtyBase = 0;
    if (avgDailyUse > 0 && it.qtyOnHandBase <= reorderPointBase) {
      const raw = avgDailyUse * (cfg.targetDays + cfg.safetyDays) - it.qtyOnHandBase;
      suggestedQtyBase = Math.max(cfg.minOrderQty, Math.ceil(raw));
      urgency = daysCover < cfg.leadTimeDays ? 'CRITICAL' : 'LOW';
    } else if (avgDailyUse > 0) {
      urgency = 'OK';
    } else if (it.qtyOnHandBase > 0) {
      urgency = 'DEAD'; // stock with no logged usage — shrinkage or data gap, both need eyes
    } else {
      urgency = 'NO_DATA';
    }
    out.push({
      itemCode: it.itemCode,
      kind: it.kind,
      unit: it.unit,
      qtyOnHandBase: it.qtyOnHandBase,
      avgDailyUse: Math.round(avgDailyUse * 1000) / 1000,
      daysCover: Number.isFinite(daysCover) ? Math.round(daysCover * 10) / 10 : null,
      reorderPointBase: Math.round(reorderPointBase * 1000) / 1000,
      suggestedQtyBase,
      urgency,
      expirySoon: it.expirySoon,
    });
  }
  out.sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || a.itemCode.localeCompare(b.itemCode));
  return { generatedAt: today, config: cfg, items: out, alerts: out.filter((i) => i.urgency === 'CRITICAL' || i.urgency === 'LOW' || i.expirySoon.length > 0) };
}
