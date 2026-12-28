// TaulCam ERP Phase B — inventory subledger core (pure, DB-free, CI-safe).
// Discipline: skills/inventory/SKILL.md + skills/_shared/{conventions,gotchas}.md
//   - on-hand is ALWAYS derived: Σ IN − Σ OUT − Σ WASTE ± Σ ADJUST (no qty column)
//   - FEFO for MEDICINE/VACCINE (earliest expiry first, ties → oldest received);
//     expired lots are NOT silently consumed — they are blocked and reported so
//     they route through WASTE instead (gotcha: absent/expired is not consumable)
//   - FIFO for FEED (oldest received first, per-lot cost)
//   - EGG consumes newest-first (eggs don't store)
//   - quantities are integer base units in BigInt; money is integer paise in BigInt
//   - COST MODEL: each lot carries its exact TOTAL cost (lotCostPaise — feed is
//     priced per kg, so a per-GRAM unit cost would round and rot books). Every
//     consuming move takes a proportional share via prefix-exact integer splits
//     (proportionalCostPaise): Σ move costs over a lot's life == lotCostPaise,
//     with the last unit absorbing the remainder. Stock VALUE = lotCost −
//     Σ consuming move costs — GL 1100/1110/1120/1130 reconciles exactly.
//   - postings follow skills/accounts/SKILL.md event map — classification lives
//     here (postingLinesForMove), nowhere else

import { assertPaise } from '../money.js';

export const LOT_KINDS = ['FEED', 'MEDICINE', 'VACCINE', 'EGG'];
export const LOT_UNITS = ['GRAM', 'DOSE', 'TABLET', 'PIECE'];
export const MOVE_KINDS = ['IN', 'OUT', 'ADJUST', 'WASTE'];
// FEED: first-in-first-out at per-lot cost; MEDICINE/VACCINE: first-expiry-first-out;
// EGG: newest first (eggs don't store).
export const CONSUMPTION_POLICY = { FEED: 'FIFO', MEDICINE: 'FEFO', VACCINE: 'FEFO', EGG: 'NEWEST' };

// skills/accounts/SKILL.md COA — inventory assets and the expense each kind's
// consumption/waste posts to. EGG has no expense account: production lots are
// nil-cost and sale-side valuation is an explicit Phase D owner decision, so no
// egg move posts to the GL in Phase B (subledger only).
export const INVENTORY_ACCOUNT = { FEED: '1100', MEDICINE: '1110', VACCINE: '1120', EGG: '1130' };
export const EXPENSE_ACCOUNT = { FEED: '5020', MEDICINE: '5030', VACCINE: '5040' };
export const VENDOR_PAYABLE_ACCOUNT = '2020'; // stock-in purchase default (Payment flow is Phase C)

export class StockError extends Error {
  constructor(message, code = 'STOCK_INVALID') {
    super(message);
    this.name = 'StockError';
    this.code = code;
  }
}

// Quantities: BigInt end to end. Accepts BigInt or a safe integer Number (test
// fixtures / JSON boundaries); rejects fractions, negatives (unless signed=true
// for ADJUST) and anything non-finite.
export function assertQty(v, label = 'qty', { signed = false } = {}) {
  let q;
  if (typeof v === 'bigint') q = v;
  else if (Number.isInteger(v)) q = BigInt(v);
  else throw new StockError(`${label}: expected integer base units, got ${typeof v} ${String(v)}`, 'STOCK_QTY');
  if (!signed && q < 0n) throw new StockError(`${label}: negative quantity is not allowed for this move kind`, 'STOCK_QTY');
  return q;
}

// The ONE kg→grams conversion point (conventions: "kg→grams conversion happens
// once, at the boundary"). DailyEntry.feedKg is a Float kg column by history;
// the stock subledger stores integer grams.
export function kgToGrams(kg) {
  const n = Number(kg);
  if (!Number.isFinite(n) || n < 0) throw new StockError(`kgToGrams: invalid kg value ${String(kg)}`, 'STOCK_QTY');
  return BigInt(Math.round(n * 1000));
}

// Derived on-hand per lot. moves: [{lotId, kind, qty (BigInt; signed for ADJUST)}].
export function onHandByLot(lots, moves) {
  const bal = new Map();
  for (const l of lots) bal.set(l.id, 0n);
  for (const m of moves) {
    if (!bal.has(m.lotId)) continue; // caller passed a scoped subset — skip foreign rows
    const q = BigInt(m.qty);
    if (m.kind === 'IN') bal.set(m.lotId, bal.get(m.lotId) + q);
    else if (m.kind === 'OUT' || m.kind === 'WASTE') bal.set(m.lotId, bal.get(m.lotId) - q);
    else if (m.kind === 'ADJUST') bal.set(m.lotId, bal.get(m.lotId) + q);
    else throw new StockError(`onHandByLot: unknown move kind "${m.kind}"`, 'STOCK_MOVE_KIND');
  }
  return bal;
}

// Per-lot consumption aggregates used by exact cost allocation: how much qty has
// left the lot (OUT/WASTE) and how much cost has already been assigned to moves.
// moves need {lotId, kind, costPaise}.
export function priorConsumedByLot(moves) {
  const by = new Map();
  for (const m of moves) {
    if (m.kind === 'IN') continue;
    const cur = by.get(m.lotId) || { qty: 0n, cost: 0n };
    cur.qty += BigInt(m.qty);
    cur.cost += BigInt(m.costPaise ?? 0n);
    by.set(m.lotId, cur);
  }
  return by;
}

// Cumulative-exact proportional cost of consuming `qty` more units from a lot.
// prefix(n) = ⌊C·n / Q⌋; this move's cost = prefix(consumed+qty) − prefix(consumed).
// Over any sequence of moves that exhausts the lot, Σ costs == C exactly (the
// last unit absorbs the integer remainder). No floats, no per-gram rounding.
export function proportionalCostPaise({ lotCostPaise, qtyIn, consumedQtyBefore, qty }) {
  const C = assertPaise(lotCostPaise, 'lotCostPaise');
  const Q = BigInt(qtyIn);
  const cum = BigInt(consumedQtyBefore);
  const q = BigInt(qty);
  if (Q <= 0n) return 0n;
  if (q <= 0n) return 0n;
  if (C <= 0n) return 0n;
  const prefix = (n) => (C * n) / Q;
  let cost = prefix(cum + q) - prefix(cum);
  if (cost < 0n) cost = 0n;
  if (cost > C) cost = C;
  return cost;
}

// Value of what is still on hand in a lot, at cost: lotCost − Σ consuming move
// costs. With the prefix-exact allocation this equals the proportional value of
// the remaining units exactly, so the GL inventory accounts reconcile to the
// stock report with zero drift.
export function lotRemainingValuePaise(lotCostPaise, moves) {
  const C = assertPaise(lotCostPaise, 'lotCostPaise');
  let consumed = 0n;
  for (const m of moves) {
    if (m.kind === 'IN') continue;
    consumed += BigInt(m.costPaise ?? 0n);
  }
  return C - consumed;
}

// Per-item summary: on-hand (base units) + value at cost (remaining-value method).
export function summarizeByItem(lots, onHand, moves) {
  const consumedByLot = priorConsumedByLot(moves || []);
  const by = new Map();
  for (const l of lots) {
    const cur = by.get(l.itemCode) || { itemCode: l.itemCode, kind: l.kind, unit: l.unit, itemName: l.itemName, onHand: 0n, valuePaise: 0n, lotCount: 0 };
    const oh = onHand.get(l.id) ?? 0n;
    cur.onHand += oh;
    cur.valuePaise += lotRemainingValuePaise(l.lotCostPaise, (moves || []).filter((m) => m.lotId === l.id));
    cur.lotCount += 1;
    by.set(l.itemCode, cur);
  }
  return [...by.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode));
}

function lotIsExpired(lot, asOf) {
  return lot.expiryDate != null && new Date(lot.expiryDate).getTime() < new Date(asOf).getTime();
}

// Consumption order per the kind's policy. Expired MEDICINE/VACCINE lots are
// excluded (reported separately by planConsumption) — silent FEFO out of expired
// stock is how expired medicine "disappears" without a WASTE record.
export function orderLotsForConsumption(lots, lotKind, asOf = new Date()) {
  const policy = CONSUMPTION_POLICY[lotKind];
  if (!policy) throw new StockError(`orderLotsForConsumption: unknown lot kind "${lotKind}"`, 'STOCK_KIND');
  const sortable = lots.map((l) => ({ ...l, expiryTime: l.expiryDate ? new Date(l.expiryDate).getTime() : null, receivedTime: new Date(l.receivedAt ?? 0).getTime() }));
  if (policy === 'FIFO') sortable.sort((a, b) => a.receivedTime - b.receivedTime || a.id - b.id);
  else if (policy === 'NEWEST') sortable.sort((a, b) => b.receivedTime - a.receivedTime || b.id - a.id);
  else sortable.sort((a, b) => {
    const ae = a.expiryTime == null, be = b.expiryTime == null; // nulls last — unknown expiry consumes last
    if (ae && be) return a.receivedTime - b.receivedTime || a.id - b.id;
    if (ae) return 1;
    if (be) return -1;
    return a.expiryTime - b.expiryTime || a.receivedTime - b.receivedTime || a.id - b.id;
  });
  return sortable;
}

// Plan how `qtyNeeded` (BigInt) is covered by open lots under the kind's policy.
// NEVER throws on shortfall — returns allocations + shortfall so each caller
// applies its own rule (manual moves reject; generators consume what exists and
// surface the gap — "absent is not zero", but a missing record must not block
// the farm's operations either). Cost allocation happens per move at creation
// (proportionalCostPaise) — allocations here stay quantity-only.
export function planConsumption({ lots, onHand, lotKind, qtyNeeded, asOf = new Date() }) {
  const need = assertQty(qtyNeeded, 'qtyNeeded');
  const ordered = orderLotsForConsumption(lots, lotKind, asOf);
  const allocations = [];
  const expiredBlocked = [];
  let remaining = need;
  for (const l of ordered) {
    if (remaining <= 0n) break;
    const oh = (onHand.get(l.id) ?? l.onHand ?? 0n);
    if (oh <= 0n) continue;
    if (lotIsExpired(l, asOf) && (lotKind === 'MEDICINE' || lotKind === 'VACCINE')) {
      expiredBlocked.push({ lotId: l.id, lotNo: l.lotNo ?? null, expiryDate: l.expiryDate, onHand: oh });
      continue;
    }
    const take = oh < remaining ? oh : remaining;
    allocations.push({ lotId: l.id, lotNo: l.lotNo ?? null, qty: take, expiryDate: l.expiryDate ?? null, receivedAt: l.receivedAt ?? null });
    remaining -= take;
  }
  return { allocations, shortfall: remaining, expiredBlocked };
}

// Manual move validation (API layer). lot is a row with computed onHand attached.
export function validateManualMove({ lot, kind, qty, memo, asOf = new Date() }) {
  if (!lot) throw new StockError('lot not found', 'STOCK_NOT_FOUND');
  if (!MOVE_KINDS.includes(kind) || kind === 'IN') throw new StockError(`"${kind}" is not a manual move kind (stock-in happens by recording a purchase lot)`, 'STOCK_MOVE_KIND');
  const reason = typeof memo === 'string' ? memo.trim() : '';
  if (kind === 'ADJUST') {
    const q = assertQty(qty, 'qty', { signed: true });
    if (q === 0n) throw new StockError('ADJUST qty must be non-zero — use OUT for consumption', 'STOCK_QTY');
    if (!reason) throw new StockError('ADJUST requires a memo — a count correction without a reason is how books stop matching reality', 'STOCK_MEMO');
    const onHand = BigInt(lot.onHand ?? 0n);
    if (onHand + q < 0n) throw new StockError(`ADJUST would take lot below zero (on-hand ${onHand}, adjustment ${q})`, 'STOCK_INSUFFICIENT');
    return { qty: q, memo: reason };
  }
  const q = assertQty(qty, 'qty'); // OUT/WASTE strictly positive
  if (q === 0n) throw new StockError('qty must be > 0', 'STOCK_QTY');
  if (!reason) throw new StockError(`${kind} requires a memo (what happened to this stock?)`, 'STOCK_MEMO');
  const onHand = BigInt(lot.onHand ?? 0n);
  if (q > onHand) throw new StockError(`insufficient stock: lot has ${onHand} ${lot.unit}, move wants ${q}`, 'STOCK_INSUFFICIENT');
  if (lotIsExpired(lot, asOf) && kind === 'OUT') {
    throw new StockError('this lot is expired — record a WASTE move instead of consuming expired stock', 'STOCK_EXPIRED');
  }
  return { qty: q, memo: reason };
}

// The event → posting map (skills/accounts/SKILL.md) as pure code. Returns the
// balanced journal legs for one stock event, or null when the event must NOT
// touch the GL:
//   - nil cost (egg production lots, zero-cost backfills): nothing moves in money
//   - egg OUT: sale-side valuation is a Phase D owner decision — subledger only
// IN  → debit Inventory (1100/1110/1120) / credit Vendor Payable 2020 (purchase;
//       settling the payable is Phase C's Payment flow)
// OUT → debit expense of the kind (5020/5030/5040) / credit inventory
// WASTE → same pair as OUT (shrinkage is recognized where the cost lives)
// ADJUST → the symmetric pair following the sign (costPaise SIGNED: found stock
//       positive → debits inventory / credits the cost account; shrink negative
//       → debits the cost account / credits inventory) — no new accounts invented
export function postingLinesForMove({ moveKind, lotKind, costPaise, memo = null }) {
  if (!MOVE_KINDS.includes(moveKind)) throw new StockError(`postingLinesForMove: unknown move kind "${moveKind}"`, 'STOCK_MOVE_KIND');
  const inv = INVENTORY_ACCOUNT[lotKind];
  if (!inv) throw new StockError(`postingLinesForMove: unknown lot kind "${lotKind}"`, 'STOCK_KIND');
  const cost = assertPaise(costPaise, 'costPaise');
  if (cost === 0n) return null;
  if (lotKind === 'EGG') return null; // nil-cost production + Phase D valuation decision
  const exp = EXPENSE_ACCOUNT[lotKind];
  if (moveKind === 'IN') {
    return [
      { accountCode: inv, debitPaise: cost, creditPaise: 0n, memo },
      { accountCode: VENDOR_PAYABLE_ACCOUNT, debitPaise: 0n, creditPaise: cost, memo },
    ];
  }
  if (moveKind === 'OUT' || moveKind === 'WASTE') {
    if (!exp) return null;
    return [
      { accountCode: exp, debitPaise: cost, creditPaise: 0n, memo },
      { accountCode: inv, debitPaise: 0n, creditPaise: cost, memo },
    ];
  }
  if (moveKind === 'ADJUST') {
    if (!exp) return null;
    // ADJUST passes a SIGNED costPaise: count-up (found stock) positive, shrink negative.
    if (cost < 0n) {
      const abs = -cost;
      return [
        { accountCode: exp, debitPaise: abs, creditPaise: 0n, memo },
        { accountCode: inv, debitPaise: 0n, creditPaise: abs, memo },
      ];
    }
    return [
      { accountCode: inv, debitPaise: cost, creditPaise: 0n, memo },
      { accountCode: exp, debitPaise: 0n, creditPaise: cost, memo },
    ];
  }
  return null;
}

// Reorder-engine input builder: real OUT moves → usage series per item.
// (skills/inventory/SKILL.md: "consumption velocity comes from real OUT moves —
// never from assumptions".) Moves outside the lookback window are dropped; the
// engine itself reports NO_DATA/DEAD when history is thin — absent data is never
// treated as zero usage here.
export function usageByItemFromMoves({ moves, lots, lookbackDays = 28, today = new Date() }) {
  const itemOf = new Map(lots.map((l) => [l.id, l.itemCode]));
  const cutoff = new Date(today).getTime() - lookbackDays * 86400000;
  const by = new Map();
  for (const m of moves) {
    if (m.kind !== 'OUT') continue;
    const itemCode = itemOf.get(m.lotId);
    if (!itemCode) continue;
    const t = new Date(m.date).getTime();
    if (t < cutoff || t > new Date(today).getTime()) continue;
    const day = new Date(t).toISOString().slice(0, 10);
    const series = by.get(itemCode) || [];
    const prev = series.find((u) => u.date === day);
    if (prev) prev.qtyUsedBase += Number(m.qty);
    else series.push({ date: day, qtyUsedBase: Number(m.qty) });
    by.set(itemCode, series);
  }
  return Object.fromEntries(by);
}
