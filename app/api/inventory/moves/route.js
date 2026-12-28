import { db } from '@/lib/db';
import { requireUser, canAccessFarm, notFoundRes } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { onHandByLot, validateManualMove, proportionalCostPaise, StockError } from '@/lib/inventory/stock';
import { postMoveToLedgerCore } from '@/lib/inventory/postFromMove';

export const dynamic = 'force-dynamic';

// POST: manual OUT (consumption), WASTE (shrinkage: expiry/spillage/breakage)
// or ADJUST (physical-count correction, signed qty) on one lot. Stock on hand is
// derived from moves — an OUT/WASTE beyond on-hand is REJECTED here (gotchas:
// "negative stock rejected at the API layer with a clear message"), and consuming
// an EXPIRED medicine/vaccine lot via OUT is redirected to WASTE. Every accepted
// move posts its balanced journal pair (nil-cost lots are subledger-only) inside
// the same transaction.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — stock belongs to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'inventoryModule')) {
    return Response.json({ error: 'The Inventory module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const lot = await db.stockLot.findUnique({ where: { id: parseInt(body.lotId, 10) } });
  if (!lot || !canAccessFarm(user, lot.farmId)) return notFoundRes('Lot');

  const kind = String(body.kind || '').toUpperCase();
  // lotId MUST be in the select — onHandByLot keys balances by m.lotId; rows
  // without it are treated as foreign and silently skipped (on-hand would read 0).
  const moves = await db.stockMove.findMany({ where: { lotId: lot.id }, select: { lotId: true, kind: true, qty: true, costPaise: true } });
  const onHand = onHandByLot([lot], moves).get(lot.id) ?? 0n;
  const priorQty = moves.filter((m) => m.kind === 'OUT' || m.kind === 'WASTE').reduce((a, m) => a + BigInt(m.qty), 0n);

  let checked;
  try {
    checked = validateManualMove({ lot: { ...lot, onHand }, kind, qty: body.qty, memo: body.memo });
  } catch (e) {
    if (e instanceof StockError) {
      const status = e.code === 'STOCK_INSUFFICIENT' || e.code === 'STOCK_EXPIRED' ? 409 : 400;
      return Response.json({ error: e.message }, { status });
    }
    throw e;
  }

  try {
    const result = await db.$transaction(async (tx) => {
      // Exact cost allocation: consuming moves take a cumulative-exact share of
      // the lot's total cost (prefix method — the last unit absorbs the remainder);
      // ADJUST takes the same share signed by the adjustment direction.
      const share = proportionalCostPaise({ lotCostPaise: lot.lotCostPaise, qtyIn: lot.qtyIn, consumedQtyBefore: priorQty, qty: checked.qty < 0n ? -checked.qty : checked.qty });
      const costPaise = kind === 'ADJUST' ? (checked.qty < 0n ? -share : share) : share;
      const move = await tx.stockMove.create({
        data: {
          farmId: lot.farmId,
          lotId: lot.id,
          kind,
          qty: checked.qty,
          costPaise,
          sourceType: 'MANUAL',
          userId: user.id,
          actor: user.name,
          memo: checked.memo,
        },
      });
      const je = await postMoveToLedgerCore(tx, {
        farmId: lot.farmId,
        moveKind: kind,
        lotKind: lot.kind,
        costPaise,
        moveId: move.id,
        userId: user.id,
        actor: user.name,
        memo: `Stock ${kind.toLowerCase()} — ${lot.itemName} (${lot.itemCode}) lot ${lot.lotNo || `#${lot.id}`}: ${checked.memo}`,
      });
      await tx.activityLog.create({
        data: {
          farmId: lot.farmId, userId: user.id, actor: user.name,
          action: `erp.stock.${kind.toLowerCase()}`,
          detail: `${lot.itemName} (${lot.itemCode}): ${kind === 'ADJUST' ? (checked.qty > 0n ? '+' : '') + checked.qty.toString() : '-' + checked.qty.toString()} ${lot.unit}${je ? ' · posted to ledger' : ' · nil cost, no posting'}`,
        },
      });
      return { move, posted: !!je };
    });
    return Response.json({ ok: true, moveId: result.move.id, posted: result.posted }, { status: 201 });
  } catch (e) {
    if (e instanceof StockError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
