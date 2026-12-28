// TaulCam ERP Phase B — idempotent stock generators (docs/erp-roadmap.md Phase B).
// Daily operations create stock facts automatically:
//   DailyEntry.feedKg  → FEED OUT moves (FIFO, grams; kg→grams ONCE here)
//   VaccineTask DONE   → VACCINE OUT moves (FEFO, doses — explicit consumeDoses)
//   EggRecord          → EGG IN lot (nil cost) + WASTE for broken (pieces)
//
// Idempotency (skills/_shared/conventions.md): every generated move carries a
// semantic sourceKey ("daily-entry:<flockId>:d<day>", "vaccine-task:<id>",
// "egg-record:<id>") and the generator short-circuits when a move with that key
// already exists — re-running never double-posts, even if the source row was
// deleted and re-created (entry ids change; the semantic key does not).
//
// Cost model (lib/inventory/stock.js): each consuming move carries its exact
// proportional share of the lot's total cost (lotCostPaise) via cumulative-exact
// integer splits — Σ move costs over a lot's life == lotCostPaise. The generator
// posts ONE balanced journal entry per source with the aggregated cost.
//
// Shortfall policy (skills/inventory/SKILL.md): stock that does not exist is NOT
// invented. Generators consume what real lots can cover and return the shortfall
// + an ActivityLog 'erp.stock.gap' — the farm's operation is never blocked by
// bookkeeping, but the gap is surfaced, never silently zero.
//
// Each generator opens its own transaction — call it with the GLOBAL db handle
// (lib/db.js), not inside another $transaction (no nesting).

import { onHandByLot, planConsumption, kgToGrams, assertQty, proportionalCostPaise } from './stock.js';
import { buildAggregatedPosting } from './postFromMove.js';
import { postEntryCore } from '../ledger/postEntry.js';

// Audit INSIDE the generator's transaction (same discipline as postEntryCore: the
// audit row commits or rolls back with the fact it describes). The shared
// lib/log.js helper uses the global client, which would escape the tx here.
async function audit(tx, { farmId, userId, actor, action, detail }) {
  await tx.activityLog.create({
    data: { farmId, farmName: null, userId: userId ?? null, actor: actor || 'system', action, detail: detail || null },
  });
}

async function logGap(tx, { farmId, userId, actor, detail }) {
  await audit(tx, { farmId, userId, actor, action: 'erp.stock.gap', detail });
}

// Lots of one farm/kind with derived on-hand + consumption aggregates attached.
// consumedQty = Σ OUT/WASTE so far (the prefix base for exact cost allocation);
// consumedCost = Σ cost already assigned to moves (informational).
async function loadLotsWithOnHand(tx, farmId, kind) {
  const lots = await tx.stockLot.findMany({ where: { farmId, kind }, orderBy: { id: 'asc' } });
  if (lots.length === 0) return [];
  const moves = await tx.stockMove.findMany({
    where: { farmId, lotId: { in: lots.map((l) => l.id) } },
    select: { lotId: true, kind: true, qty: true, costPaise: true },
  });
  const onHand = onHandByLot(lots, moves);
  const agg = new Map(lots.map((l) => [l.id, { consumedQty: 0n, consumedCost: 0n }]));
  for (const m of moves) {
    if (m.kind === 'IN') continue;
    const a = agg.get(m.lotId);
    if (!a) continue;
    if (m.kind === 'OUT' || m.kind === 'WASTE') a.consumedQty += BigInt(m.qty);
    a.consumedCost += BigInt(m.costPaise ?? 0n);
  }
  return lots.map((l) => ({ ...l, onHand: onHand.get(l.id) ?? 0n, ...agg.get(l.id) }));
}

// Create the consuming moves for a plan + allocate exact costs. Shared by both
// generators (identical shape). Returns created move ids and the total cost.
async function createConsumptionMoves(tx, { farmId, lotsById, allocations, sourceType, sourceId, sourceKey, userId, actor, memoPer }) {
  const moveIds = [];
  let totalCost = 0n;
  for (const a of allocations) {
    const lot = lotsById.get(a.lotId);
    const cost = proportionalCostPaise({ lotCostPaise: lot.lotCostPaise, qtyIn: lot.qtyIn, consumedQtyBefore: lot.consumedQty, qty: a.qty });
    lot.consumedQty += a.qty; // running prefix — exact across multiple generator runs
    const m = await tx.stockMove.create({
      data: {
        farmId,
        lotId: a.lotId,
        kind: 'OUT',
        qty: a.qty,
        costPaise: cost,
        sourceType,
        sourceId,
        sourceKey,
        userId,
        actor: actor || 'system',
        memo: memoPer(a),
      },
      select: { id: true, costPaise: true },
    });
    moveIds.push(m.id);
    totalCost += m.costPaise;
  }
  return { moveIds, totalCost };
}

// ---------- DailyEntry.feedKg → FEED OUT (FIFO) ----------
export async function generateMovesForDailyEntry(db, { farmId, entry, flock, userId = null, actor = null }) {
  return db.$transaction(async (tx) => {
    const sourceKey = `daily-entry:${flock.id}:d${entry.dayNumber}`;
    const existing = await tx.stockMove.findFirst({ where: { farmId, sourceKey, kind: 'OUT' }, select: { id: true } });
    if (existing) return { generated: false, reason: 'ALREADY_GENERATED' };

    const grams = kgToGrams(entry.feedKg); // kg → grams ONCE, at this boundary
    if (grams <= 0n) return { generated: false, reason: 'NO_FEED' };

    const lots = await loadLotsWithOnHand(tx, farmId, 'FEED');
    const onHand = new Map(lots.map((l) => [l.id, l.onHand]));
    const plan = planConsumption({ lots, onHand, lotKind: 'FEED', qtyNeeded: grams, asOf: entry.date });
    if (plan.allocations.length === 0) {
      await logGap(tx, {
        farmId, userId, actor,
        detail: `${flock.code} day ${entry.dayNumber}: ${entry.feedKg} kg feed consumed but no FEED stock recorded — record the purchase in Inventory to track cost`,
      });
      return { generated: false, reason: 'NO_STOCK', shortfall: plan.shortfall };
    }

    const lotsById = new Map(lots.map((l) => [l.id, l]));
    const { moveIds, totalCost } = await createConsumptionMoves(tx, {
      farmId, lotsById, allocations: plan.allocations,
      sourceType: 'DAILY_ENTRY', sourceId: entry.id, sourceKey, userId, actor,
      memoPer: (a) => `${flock.code} day ${entry.dayNumber} feed · lot ${a.lotNo || `#${a.lotId}`}`,
    });

    // One financial fact (this day's feed consumption) → one balanced entry,
    // even when the grams came from several FIFO lots.
    let journalEntryId = null;
    const posting = buildAggregatedPosting({ moveKind: 'OUT', lotKind: 'FEED', totalCostPaise: totalCost });
    if (posting && totalCost > 0n) {
      const je = await postEntryCore(tx, {
        farmId,
        date: entry.date,
        memo: `Daily feed consumption — flock ${flock.code} day ${entry.dayNumber} (${grams}g from ${plan.allocations.length} lot${plan.allocations.length > 1 ? 's' : ''})`,
        sourceType: 'STOCK_MOVE',
        sourceId: moveIds[0],
        userId,
        actor: actor || 'system',
        lines: posting,
      });
      journalEntryId = je.id;
    }

    if (plan.shortfall > 0n) {
      await logGap(tx, {
        farmId, userId, actor,
        detail: `${flock.code} day ${entry.dayNumber}: shortfall ${plan.shortfall}g — recorded stock covered only ${grams - plan.shortfall}g of ${grams}g feed`,
      });
    }
    await audit(tx, { farmId, userId, actor, action: 'erp.stock.consume', detail: `${flock.code} day ${entry.dayNumber}: ${grams}g feed (FIFO, ${plan.allocations.length} lot${plan.allocations.length > 1 ? 's' : ''})` });
    return { generated: true, movesCount: moveIds.length, costPaise: totalCost, shortfall: plan.shortfall, journalEntryId, sourceKey };
  });
}

// ---------- VaccineTask completion → VACCINE OUT (FEFO) ----------
// dosesUsed + itemCode come EXPLICITLY from the caller (UI dropdown of on-hand
// vaccine items + doses administered). The task's free-text `dose` field is
// advisory text like "0.5 ml" — parsing it into doses would invent a fact.
export async function generateMovesForVaccineTask(db, { farmId, task, flock, dosesUsed, itemCode, userId = null, actor = null }) {
  return db.$transaction(async (tx) => {
    const doses = assertQty(dosesUsed, 'dosesUsed');
    if (doses <= 0n) return { generated: false, reason: 'NO_DOSES' };
    const code = String(itemCode || '').trim();
    if (!code) return { generated: false, reason: 'NO_ITEM' };

    const sourceKey = `vaccine-task:${task.id}`;
    const existing = await tx.stockMove.findFirst({ where: { farmId, sourceKey, kind: 'OUT' }, select: { id: true } });
    if (existing) return { generated: false, reason: 'ALREADY_GENERATED' };

    const lots = (await loadLotsWithOnHand(tx, farmId, 'VACCINE')).filter((l) => l.itemCode === code);
    const onHand = new Map(lots.map((l) => [l.id, l.onHand]));
    const plan = planConsumption({ lots, onHand, lotKind: 'VACCINE', qtyNeeded: doses });
    if (plan.allocations.length === 0) {
      await logGap(tx, {
        farmId, userId, actor,
        detail: `${flock.code} ${task.vaccine} (day ${task.dayNumber}): ${doses} doses used but item ${code} has no open VACCINE stock — record the purchase in Inventory`,
      });
      return { generated: false, reason: 'NO_STOCK', shortfall: plan.shortfall, expiredBlocked: plan.expiredBlocked };
    }

    const lotsById = new Map(lots.map((l) => [l.id, l]));
    const { moveIds, totalCost } = await createConsumptionMoves(tx, {
      farmId, lotsById, allocations: plan.allocations,
      sourceType: 'VACCINE_TASK', sourceId: task.id, sourceKey, userId, actor,
      memoPer: (a) => `${flock.code} ${task.vaccine} day ${task.dayNumber} · lot ${a.lotNo || `#${a.lotId}`}${a.expiryDate ? ` (exp ${new Date(a.expiryDate).toISOString().slice(0, 10)})` : ''}`,
    });

    let journalEntryId = null;
    const posting = buildAggregatedPosting({ moveKind: 'OUT', lotKind: 'VACCINE', totalCostPaise: totalCost });
    if (posting && totalCost > 0n) {
      const je = await postEntryCore(tx, {
        farmId,
        memo: `Vaccine consumption — flock ${flock.code} ${task.vaccine} (day ${task.dayNumber}, ${doses} doses)`,
        sourceType: 'STOCK_MOVE',
        sourceId: moveIds[0],
        userId,
        actor: actor || 'system',
        lines: posting,
      });
      journalEntryId = je.id;
    }

    if (plan.shortfall > 0n) {
      await logGap(tx, {
        farmId, userId, actor,
        detail: `${flock.code} ${task.vaccine}: shortfall ${plan.shortfall} doses — recorded stock covered only ${doses - plan.shortfall} of ${doses}`,
      });
    }
    await audit(tx, { farmId, userId, actor, action: 'erp.stock.consume', detail: `${flock.code} ${task.vaccine}: ${doses} doses (FEFO, ${plan.allocations.length} lot${plan.allocations.length > 1 ? 's' : ''})` });
    return { generated: true, movesCount: moveIds.length, costPaise: totalCost, shortfall: plan.shortfall, expiredBlocked: plan.expiredBlocked, journalEntryId, sourceKey };
  });
}

// ---------- EggRecord → EGG IN lot (nil cost) + WASTE for broken ----------
export async function generateMovesForEggRecord(db, { farmId, record, userId = null, actor = null }) {
  return db.$transaction(async (tx) => {
    const sourceKey = `egg-record:${record.id}`;
    const existing = await tx.stockMove.findFirst({ where: { farmId, sourceKey, kind: 'IN' }, select: { id: true } });
    if (existing) return { generated: false, reason: 'ALREADY_GENERATED' };

    const collected = Math.max(0, parseInt(record.collected, 10) || 0);
    const broken = Math.max(0, parseInt(record.broken, 10) || 0);
    if (collected <= 0) return { generated: false, reason: 'NO_EGGS' };

    const lot = await tx.stockLot.create({
      data: {
        farmId,
        kind: 'EGG',
        itemCode: 'EGG-DAILY',
        itemName: `Eggs — ${new Date(record.date).toISOString().slice(0, 10)}`,
        unit: 'PIECE',
        qtyIn: BigInt(collected),
        lotCostPaise: 0n, // production lot at nil cost — valuation is a Phase D owner decision
        receivedAt: record.date,
        sourceType: 'EGG_RECORD',
        sourceId: record.id,
      },
    });

    await tx.stockMove.create({
      data: {
        farmId, lotId: lot.id, kind: 'IN', qty: BigInt(collected), costPaise: 0n,
        sourceType: 'EGG_RECORD', sourceId: record.id, sourceKey,
        userId, actor: actor || 'system',
        memo: `collection ${new Date(record.date).toISOString().slice(0, 10)}`,
      },
    });
    // Broken eggs are a physical fact that existed and was destroyed — WASTE, not silence.
    if (broken > 0) {
      await tx.stockMove.create({
        data: {
          farmId, lotId: lot.id, kind: 'WASTE', qty: BigInt(broken), costPaise: 0n,
          sourceType: 'EGG_RECORD', sourceId: record.id, sourceKey,
          userId, actor: actor || 'system',
          memo: `broken/cracked at collection (${new Date(record.date).toISOString().slice(0, 10)})`,
        },
      });
    }
    // Nil cost → no journal entry (see postFromMove.js header). Subledger only.
    await audit(tx, { farmId, userId, actor, action: 'erp.stock.in', detail: `eggs ${collected} in${broken > 0 ? `, ${broken} broken (waste)` : ''} · lot #${lot.id}` });
    return { generated: true, lotId: lot.id, movesCount: broken > 0 ? 2 : 1, wasteQty: BigInt(broken), sourceKey };
  });
}
