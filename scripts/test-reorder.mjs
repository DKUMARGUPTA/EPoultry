// Reorder engine tests (run: node scripts/test-reorder.mjs) — pure, CI-safe.
// Engine is unit-agnostic (kg / doses / eggs are "base units").
import { analyzeReorder } from '../lib/inventory/reorder.js';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
const throws = (fn, name) => {
  try { fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch { console.log('ok:', name); }
};

const TODAY = new Date('2026-12-28T00:00:00Z');
const day = (n) => new Date(Date.UTC(2026, 11, 28 - n)); // n days before today

/* CRITICAL: cover below lead time */
const r1 = analyzeReorder({
  today: TODAY,
  config: { leadTimeDays: 7, safetyDays: 3, targetDays: 21 },
  lots: [{ itemCode: 'FEED-PS', kind: 'FEED', unit: 'kg', qtyOnHandBase: 100 }],
  usageByItem: { 'FEED-PS': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 10 })) }, // steady 10/day over 28d
});
const ps = r1.items.find((i) => i.itemCode === 'FEED-PS');
ok(ps.avgDailyUse === 10, 'reorder: steady series -> avgDailyUse = total/28');
ok(ps.daysCover === 10, 'reorder: 100kg @10/day -> 10 days cover');
ok(ps.urgency === 'LOW', 'reorder: onHand(100) <= ROP(130) but cover(10) >= lead(7) -> LOW (boundary pinned)');

/* Fix fixture for a real CRITICAL: on-hand 50 @10/day = 5 days < 7 lead */
const r2 = analyzeReorder({
  today: TODAY,
  config: { leadTimeDays: 7, safetyDays: 3, targetDays: 21 },
  lots: [{ itemCode: 'FEED-PS', kind: 'FEED', unit: 'kg', qtyOnHandBase: 50 }],
  usageByItem: { 'FEED-PS': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 10 })) },
});
const ps2 = r2.items.find((i) => i.itemCode === 'FEED-PS');
ok(ps2.urgency === 'CRITICAL', 'reorder: 5-day cover < 7-day lead -> CRITICAL');
// suggested = ceil(10*(21+3) - 50) = 190
ok(ps2.suggestedQtyBase === 190, 'reorder: suggested = ceil(avg*(target+safety) - onHand)');
ok(r2.alerts.some((a) => a.itemCode === 'FEED-PS' && a.urgency === 'CRITICAL'), 'reorder: CRITICAL lands in alerts');

/* OK: plenty of stock */
const r3 = analyzeReorder({
  today: TODAY,
  lots: [{ itemCode: 'FEED-GR', qtyOnHandBase: 5000 }],
  usageByItem: { 'FEED-GR': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 10 })) },
});
ok(r3.items[0].urgency === 'OK' && r3.items[0].suggestedQtyBase === 0, 'reorder: 500 days cover -> OK, no suggestion');
ok(r3.alerts.length === 0, 'reorder: no alerts when everything OK');

/* DEAD: stock with no usage — not OK, needs eyes */
const r4 = analyzeReorder({
  today: TODAY,
  lots: [{ itemCode: 'MED-OLD', kind: 'MEDICINE', qtyOnHandBase: 25 }],
  usageByItem: {},
});
ok(r4.items[0].urgency === 'DEAD', 'reorder: stock + zero logged usage -> DEAD (absent is not zero)');

/* NO_DATA: nothing at all */
const r5 = analyzeReorder({ today: TODAY, lots: [{ itemCode: 'VAC-NEW', qtyOnHandBase: 0 }], usageByItem: {} });
ok(r5.items[0].urgency === 'NO_DATA', 'reorder: no stock + no usage -> NO_DATA (not OK)');

/* Expiry warning adds to alerts even when quantity is fine */
const r6 = analyzeReorder({
  today: TODAY,
  config: { expiryWarnDays: 30 },
  lots: [{ itemCode: 'VAC-NDV', kind: 'VACCINE', qtyOnHandBase: 400, expiry: new Date('2027-01-10T00:00:00Z'), lotCode: 'L-7' }],
  usageByItem: { 'VAC-NDV': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 1 })) },
});
const vac = r6.items.find((i) => i.itemCode === 'VAC-NDV');
ok(vac.urgency === 'OK' && vac.expirySoon.length === 1, 'reorder: healthy quantity but expiring lot flagged');
ok(r6.alerts.some((a) => a.itemCode === 'VAC-NDV' && a.expirySoon.length > 0), 'reorder: expiry-only lot appears in alerts');

/* Multi-lot aggregation + sorting: CRITICAL first */
const r7 = analyzeReorder({
  today: TODAY,
  lots: [
    { itemCode: 'MED-B', qtyOnHandBase: 900 },
    { itemCode: 'FEED-A', qtyOnHandBase: 40 },
    { itemCode: 'FEED-A', qtyOnHandBase: 20 }, // second lot aggregates
  ],
  usageByItem: {
    'MED-B': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 2 })), // ~16/day? no: 2*28/28 = 2/day, ROP 16, onHand 900 -> OK
    'FEED-A': Array.from({ length: 28 }, (_, i) => ({ date: day(27 - i), qtyUsedBase: 10 })),
  },
});
ok(r7.items.find((i) => i.itemCode === 'FEED-A').qtyOnHandBase === 60, 'reorder: multi-lot on-hand aggregates');
ok(r7.items[0].itemCode === 'FEED-A' && r7.items[0].urgency === 'CRITICAL', 'reorder: CRITICAL sorts first');
throws(() => analyzeReorder({ today: TODAY, lots: [{ qtyOnHandBase: 5 }] }), 'reorder: lot without itemCode rejected');
throws(() => analyzeReorder({ today: TODAY, lots: 'nope' }), 'reorder: non-array lots rejected');

console.log(fail ? `\n${fail} FAILED` : '\nALL REORDER TESTS PASS');
process.exit(fail ? 1 : 0);
