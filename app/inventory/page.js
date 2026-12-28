import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { onHandByLot, summarizeByItem, usageByItemFromMoves, lotRemainingValuePaise } from '@/lib/inventory/stock';
import { analyzeReorder } from '@/lib/inventory/reorder';
import { PurchaseForm, MoveForm } from '@/components/inventory-client';
import { SectionCard, Empty } from '@/components/charts';
import { inr, fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const URGENCY_STYLE = {
  CRITICAL: { bg: '#d93025', label: 'CRITICAL' },
  LOW: { bg: '#f29900', label: 'LOW' },
  OK: { bg: '#188038', label: 'OK' },
  DEAD: { bg: '#5f6368', label: 'NO USAGE LOGGED' },
  NO_DATA: { bg: '#5f6368', label: 'NOT ENOUGH HISTORY' },
};

function fmtQty(unit, n) {
  if (unit === 'GRAM') return Math.abs(n) >= 1000 ? `${(n / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg` : `${n} g`;
  return `${n.toLocaleString('en-IN')} ${unit === 'DOSE' ? 'doses' : unit === 'TABLET' ? 'tablets' : 'pieces'}`;
}

export default async function InventoryPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const farmId = user?.farmId || null;
  const farm = farmId ? await db.farm.findUnique({ where: { id: farmId } }) : null;

  if (farmId && !featureEnabled(farm?.plan || 'FREE', 'inventoryModule')) {
    return (
      <>
        <h1 className="page-title">Inventory</h1>
        <div className="page-sub">Feed, medicine, vaccine and egg stock — lots, FEFO/FIFO, reorder alerts</div>
        <div className="card"><Empty>The Inventory module is part of the <b>Pro</b> plan.<br /><br /><Link className="btn b-blue" href="/pricing">See Plans &amp; Upgrade</Link></Empty></div>
      </>
    );
  }

  if (!farmId) {
    return (
      <>
        <h1 className="page-title">Inventory</h1>
        <div className="page-sub">Feed, medicine, vaccine and egg stock — lots, FEFO/FIFO, reorder alerts</div>
        <div className="card"><Empty>Stock belongs to a farm — your account has no farm context.</Empty></div>
      </>
    );
  }

  const lots = await db.stockLot.findMany({ where: { farmId }, orderBy: { id: 'desc' }, take: 200 });
  const moves = await db.stockMove.findMany({ where: { farmId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] });
  const onHand = onHandByLot(lots, moves);
  const items = summarizeByItem(lots, onHand);
  const usage = usageByItemFromMoves({ moves, lots, lookbackDays: 28 });
  const reorder = analyzeReorder({
    lots: lots.map((l) => ({ itemCode: l.itemCode, kind: l.kind, unit: l.unit, qtyOnHandBase: Number(onHand.get(l.id) ?? 0n), expiry: l.expiryDate, lotCode: l.lotNo })),
    usageByItem: usage,
  });

  const totalValuePaise = items.reduce((a, i) => a + i.valuePaise, 0n);
  const byKind = { FEED: 0n, MEDICINE: 0n, VACCINE: 0n, EGG: 0n };
  for (const i of items) byKind[i.kind] += i.valuePaise;
  const feedItem = items.find((i) => i.kind === 'FEED');
  const eggItem = items.find((i) => i.kind === 'EGG');
  const alerts = reorder.alerts || [];
  const noSignal = reorder.items.filter((i) => i.urgency === 'DEAD' || i.urgency === 'NO_DATA');

  const openLots = lots
    .map((l) => ({ ...l, oh: Number(onHand.get(l.id) ?? 0n) }))
    .filter((l) => l.oh > 0)
    .map((l) => ({
      id: l.id,
      kind: l.kind,
      label: `${l.itemName} (${l.itemCode}) · lot ${l.lotNo || `#${l.id}`} · ${fmtQty(l.unit, l.oh)} on hand${l.expiryDate ? ` · exp ${new Date(l.expiryDate).toISOString().slice(0, 10)}` : ''}`,
    }));

  return (
    <>
      <div className="flex-between">
        <div>
          <h1 className="page-title">Inventory</h1>
          <div className="page-sub">Stock is money already spent — every purchase, use and loss recorded; on-hand is always derived from moves</div>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{feedItem ? fmtQty('GRAM', Number(feedItem.onHand)) : '—'}</div><div className="l">Feed on hand</div></div>
        <div className="stat"><div className="v">{eggItem ? fmtQty('PIECE', Number(eggItem.onHand)) : '—'}</div><div className="l">Eggs on hand</div></div>
        <div className="stat"><div className="v">{inr(Number(byKind.MEDICINE + byKind.VACCINE) / 100)}</div><div className="l">Medicine + vaccine value</div></div>
        <div className="stat"><div className="v">{inr(Number(byKind.FEED) / 100)}</div><div className="l">Feed value (FIFO)</div></div>
        <div className="stat good"><div className="v">{inr(Number(totalValuePaise) / 100)}</div><div className="l">Total stock value</div></div>
      </div>

      <SectionCard title="Reorder &amp; expiry alerts" right={<span className="muted">velocity from the last 28 days of real usage</span>}>
        {alerts.length === 0 && noSignal.length === 0 && <Empty>No alerts — every tracked item has healthy cover and no expiry warnings.</Empty>}
        {alerts.length > 0 && (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Item</th><th>Status</th><th>On hand</th><th>Avg use/day (28d)</th><th>Days of cover</th><th>Suggested buy</th><th>Expiry warnings</th></tr></thead>
              <tbody>
                {alerts.map((a) => (
                  <tr key={a.itemCode}>
                    <td><b>{a.itemCode}</b></td>
                    <td><span style={{ background: URGENCY_STYLE[a.urgency]?.bg || '#5f6368', color: '#fff', borderRadius: 4, padding: '2px 8px', fontSize: 11 }}>{URGENCY_STYLE[a.urgency]?.label || a.urgency}</span></td>
                    <td className="num">{a.qtyOnHandBase.toLocaleString('en-IN')}</td>
                    <td className="num">{a.avgDailyUse.toLocaleString('en-IN')}</td>
                    <td className="num">{a.daysCover == null ? '—' : `${a.daysCover} days`}</td>
                    <td className="num">{a.suggestedQtyBase > 0 ? `${a.suggestedQtyBase.toLocaleString('en-IN')} ${a.unit === 'GRAM' ? 'g' : (a.unit || '').toLowerCase()}` : '—'}</td>
                    <td className="muted">{a.expirySoon.length ? a.expirySoon.map((e) => `lot ${e.lotCode || '?'} exp in ${e.daysToExpiry}d`).join(', ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {noSignal.length > 0 && (
          <p className="muted mt8">
            Needs eyes (no buy suggestion — the data says nothing yet): {noSignal.map((i) => `${i.itemCode} (${i.urgency === 'DEAD' ? 'stock with no logged usage' : 'no usage history'})`).join('; ')}.
          </p>
        )}
        <p className="muted mt8">Suggested quantities are advisory — nothing is ordered automatically. Feed velocity reads grams/day; medicine/vaccine in doses/tablets per day.</p>
      </SectionCard>

      <div className="grid2">
        <SectionCard title="Record a purchase (stock in)">
          <PurchaseForm />
          <p className="muted mt8">A balanced journal pair posts automatically: inventory debit / vendor payable credit (₹0-cost lots are recorded without a posting). Egg stock is not entered here — egg records create it.</p>
        </SectionCard>
        <SectionCard title="Record usage, waste or a count correction">
          <MoveForm lots={openLots} />
          <p className="muted mt8">Usage beyond on-hand is rejected. Expired medicine/vaccine must go out as WASTE, not consumption. Corrections need a reason — that is what keeps books honest.</p>
        </SectionCard>
      </div>

      <SectionCard title="Lots" right={<span className="muted">{lots.length} lots</span>}>
        {lots.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Item</th><th>Kind</th><th>Lot</th><th>Supplier</th><th>Received</th><th>Expiry</th><th>On hand</th><th>Lot cost</th><th>Remaining value</th></tr></thead>
              <tbody>
                {lots.slice(0, 40).map((l) => {
                  const oh = Number(onHand.get(l.id) ?? 0n);
                  const expired = l.expiryDate && new Date(l.expiryDate).getTime() < Date.now();
                  return (
                    <tr key={l.id}>
                      <td><b>{l.itemName}</b><br /><span className="muted">{l.itemCode}</span></td>
                      <td>{l.kind}</td>
                      <td>{l.lotNo || `#${l.id}`}</td>
                      <td>{l.supplierName || '—'}</td>
                      <td>{fmtDate(l.receivedAt)}</td>
                      <td>{l.expiryDate ? <span style={expired ? { color: '#d93025', fontWeight: 700 } : null}>{fmtDate(l.expiryDate)}{expired ? ' (expired)' : ''}</span> : '—'}</td>
                      <td className="num"><b>{fmtQty(l.unit, oh)}</b></td>
                      <td className="num">{Number(l.lotCostPaise) > 0 ? inr(Number(l.lotCostPaise) / 100) : 'nil'}</td>
                      <td className="num">{inr(Number(lotRemainingValuePaise(l.lotCostPaise, moves.filter((m) => m.lotId === l.id))) / 100)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No stock lots yet — record your first purchase above. Daily feed consumption starts costing once lots exist.</Empty>}
      </SectionCard>

      <SectionCard title="Recent stock moves" right={<span className="muted">last {Math.min(30, moves.length)} of {moves.length}</span>}>
        {moves.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Move</th><th>Qty</th><th>Source</th><th>By</th><th>Detail</th></tr></thead>
              <tbody>
                {moves.slice(0, 30).map((m) => {
                  const lot = lots.find((l) => l.id === m.lotId);
                  return (
                    <tr key={m.id}>
                      <td>{fmtDate(m.date)}</td>
                      <td><b>{m.kind}</b></td>
                      <td className="num">{fmtQty(lot?.unit || 'PIECE', Number(m.qty))}</td>
                      <td className="muted">{m.sourceType}{m.sourceId ? ` #${m.sourceId}` : ''}</td>
                      <td>{m.actor || 'system'}</td>
                      <td className="muted">{m.memo || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No stock moves yet.</Empty>}
      </SectionCard>
    </>
  );
}
