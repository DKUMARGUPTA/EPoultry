import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { LOT_UNITS, assertQty, onHandByLot, summarizeByItem, usageByItemFromMoves, lotRemainingValuePaise, StockError } from '@/lib/inventory/stock';
import { postMoveToLedgerCore } from '@/lib/inventory/postFromMove';
import { analyzeReorder } from '@/lib/inventory/reorder';

export const dynamic = 'force-dynamic';

// Manual purchase lots are FEED/MEDICINE/VACCINE only — EGG lots are production
// facts generated from EggRecord (nil cost); a hand-entered "egg purchase" would
// double the subledger against the records that are the source of truth.
const MANUAL_KINDS = ['FEED', 'MEDICINE', 'VACCINE'];

// GET: full farm stock picture — derived on-hand per item/lot, recent moves, and
// the reorder analysis wired to the Phase A engine (real OUT-move velocity).
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ items: [], lots: [], moves: [], reorder: { items: [], alerts: [] } });

  const lots = await db.stockLot.findMany({ where: { farmId: user.farmId }, orderBy: { id: 'asc' } });
  const moves = await db.stockMove.findMany({ where: { farmId: user.farmId }, orderBy: { date: 'desc' } });
  const onHand = onHandByLot(lots, moves);

  const items = summarizeByItem(lots, onHand, moves).map((i) => ({
    ...i,
    onHand: Number(i.onHand),
    valuePaise: Number(i.valuePaise),
  }));

  const lotRows = lots.map((l) => ({
    id: l.id,
    kind: l.kind,
    itemCode: l.itemCode,
    itemName: l.itemName,
    unit: l.unit,
    lotNo: l.lotNo,
    supplierName: l.supplierName,
    expiryDate: l.expiryDate,
    receivedAt: l.receivedAt,
    qtyIn: Number(l.qtyIn),
    lotCostPaise: Number(l.lotCostPaise),
    onHand: Number(onHand.get(l.id) ?? 0n),
    onHandValuePaise: Number(lotRemainingValuePaise(l.lotCostPaise, moves.filter((m) => m.lotId === l.id))),
  }));

  // Reorder analysis over REAL consumption — the engine is unit-agnostic;
  // FEED arrives in grams so velocities read grams/day (UI divides by 1000).
  const usage = usageByItemFromMoves({ moves, lots, lookbackDays: 28 });
  const reorder = analyzeReorder({
    lots: lotRows.map((l) => ({ itemCode: l.itemCode, kind: l.kind, unit: l.unit, qtyOnHandBase: l.onHand, expiry: l.expiryDate, lotCode: l.lotNo })),
    usageByItem: usage,
  });

  const moveRows = moves.slice(0, 40).map((m) => ({
    id: m.id,
    kind: m.kind,
    qty: Number(m.qty),
    date: m.date,
    sourceType: m.sourceType,
    actor: m.actor,
    memo: m.memo,
    lotId: m.lotId,
    itemCode: lots.find((l) => l.id === m.lotId)?.itemCode || null,
    unit: lots.find((l) => l.id === m.lotId)?.unit || null,
  }));

  return Response.json({ items, lots: lotRows, moves: moveRows, reorder });
}

// POST: record a purchase — creates the lot, its IN move, and the balanced
// journal pair (debit inventory 1100/1110/1120 / credit vendor payable 2020)
// in ONE transaction. A nil-cost lot (donation/backfill) posts nothing — the
// subledger still records the physical fact.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — stock belongs to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'inventoryModule')) {
    return Response.json({ error: 'The Inventory module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const kind = String(body.kind || '').toUpperCase();
  if (!MANUAL_KINDS.includes(kind)) return Response.json({ error: 'kind must be FEED, MEDICINE or VACCINE (eggs enter stock automatically from egg records)' }, { status: 400 });
  const unit = String(body.unit || '').toUpperCase();
  if (!LOT_UNITS.includes(unit)) return Response.json({ error: 'unit must be GRAM, DOSE, TABLET or PIECE' }, { status: 400 });

  const itemCode = String(body.itemCode || '').trim().toUpperCase();
  const itemName = String(body.itemName || '').trim();
  if (!itemCode || !itemName) return Response.json({ error: 'Item code and name are required' }, { status: 400 });

  let qty;
  try {
    qty = assertQty(body.qty, 'qty');
  } catch {
    return Response.json({ error: 'Quantity must be a whole number of base units (grams/doses/tablets/pieces)' }, { status: 400 });
  }
  if (qty <= 0n) return Response.json({ error: 'Quantity must be greater than 0' }, { status: 400 });

  // The lot carries its EXACT TOTAL cost (per-GRAM unit pricing would round and
  // rot books — feed is bought per kg). Cost per move is allocated proportionally
  // with exact integer splits at consumption time.
  let lotCostPaise;
  try {
    lotCostPaise = body.totalCost === '' || body.totalCost == null ? 0n : toPaise(body.totalCost); // rupees (string ok) → paise, ONCE here
  } catch {
    return Response.json({ error: 'Total cost is not a valid rupee amount' }, { status: 400 });
  }
  if (lotCostPaise < 0n) return Response.json({ error: 'Total cost cannot be negative' }, { status: 400 });

  let expiryDate = null;
  if (kind === 'MEDICINE' || kind === 'VACCINE') {
    if (!body.expiryDate) return Response.json({ error: 'Expiry date is required for medicine and vaccine lots — FEFO depends on it' }, { status: 400 });
    expiryDate = new Date(body.expiryDate);
    if (isNaN(expiryDate.getTime())) return Response.json({ error: 'Invalid expiry date' }, { status: 400 });
  }

  try {
    const result = await db.$transaction(async (tx) => {
      const lot = await tx.stockLot.create({
        data: {
          farmId: user.farmId,
          kind,
          itemCode,
          itemName,
          unit,
          qtyIn: qty,
          lotCostPaise,
          supplierName: body.supplierName?.trim().slice(0, 120) || null,
          lotNo: body.lotNo?.trim().slice(0, 80) || null,
          expiryDate,
        },
      });
      const move = await tx.stockMove.create({
        data: {
          farmId: user.farmId,
          lotId: lot.id,
          kind: 'IN',
          qty,
          costPaise: lotCostPaise, // the IN move carries the lot's whole cost
          sourceType: 'MANUAL',
          userId: user.id,
          actor: user.name,
          memo: `purchase${body.supplierName?.trim() ? ` from ${body.supplierName.trim()}` : ''}`,
        },
      });
      // Purchase posting: debit inventory / credit vendor payable (settled in Phase C).
      const je = await postMoveToLedgerCore(tx, {
        farmId: user.farmId,
        moveKind: 'IN',
        lotKind: kind,
        costPaise: lotCostPaise,
        moveId: move.id,
        userId: user.id,
        actor: user.name,
        memo: `Stock purchase — ${itemName} (${itemCode}) lot ${lot.lotNo || `#${lot.id}`}`,
      });
      await tx.activityLog.create({
        data: {
          farmId: user.farmId, userId: user.id, actor: user.name,
          action: 'erp.stock.in',
          detail: `${itemName} (${itemCode}): ${qty} ${unit} · total ₹${Number(lotCostPaise) / 100}${je ? ' · posted to ledger' : ' · nil cost, no posting'}`,
        },
      });
      return { lot, posted: !!je };
    });
    return Response.json({ ok: true, lotId: result.lot.id, posted: result.posted }, { status: 201 });
  } catch (e) {
    if (e instanceof StockError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
