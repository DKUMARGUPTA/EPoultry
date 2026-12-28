// ERP Phase B inventory tests (run: node scripts/test-inventory.mjs)
// Pure parts always run (CI-safe, DB-free): FIFO/FEFO ordering, shortfall policy,
// manual-move validation, posting classification, EXACT cost allocation
// (lot-total cost, cumulative prefix splits), usage-series building.
// Integration with a real SQLite database runs only when DATABASE_URL is set —
// CI runs without it and skips (mirrors test-ledger.mjs).
import {
  LOT_KINDS, MOVE_KINDS, CONSUMPTION_POLICY,
  assertQty, kgToGrams, onHandByLot, summarizeByItem, orderLotsForConsumption,
  planConsumption, validateManualMove, postingLinesForMove, usageByItemFromMoves,
  proportionalCostPaise, lotRemainingValuePaise, priorConsumedByLot, StockError,
} from '../lib/inventory/stock.js';
import { buildMovePosting, buildAggregatedPosting } from '../lib/inventory/postFromMove.js';
import { generateMovesForDailyEntry, generateMovesForVaccineTask, generateMovesForEggRecord } from '../lib/inventory/generate.js';
import { trialBalance, postEntry } from '../lib/ledger/postEntry.js';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
const throws = (fn, name, code) => {
  try { fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch (e) {
    if (code && !(e instanceof StockError && e.code === code)) { console.error('FAIL:', name, `(wrong error: ${e.code || e.constructor.name}: ${e.message})`); fail++; }
    else console.log('ok:', name);
  }
};
const B = (n) => BigInt(n);
const day = (offset) => new Date(Date.now() + offset * 86400000);

ok(LOT_KINDS.join() === 'FEED,MEDICINE,VACCINE,EGG' && MOVE_KINDS.join() === 'IN,OUT,ADJUST,WASTE', 'constants: kinds fixed');
ok(CONSUMPTION_POLICY.FEED === 'FIFO' && CONSUMPTION_POLICY.MEDICINE === 'FEFO' && CONSUMPTION_POLICY.VACCINE === 'FEFO' && CONSUMPTION_POLICY.EGG === 'NEWEST', 'constants: policies per kind');

/* ---------- quantities (pure) ---------- */
ok(kgToGrams(2.5) === B(2500), 'kgToGrams: 2.5 kg → 2500 g (boundary conversion, once)');
ok(kgToGrams(0) === 0n && kgToGrams('3') === B(3000), 'kgToGrams: 0 and string kg accepted');
throws(() => kgToGrams(-1), 'kgToGrams: negative kg rejected');
throws(() => kgToGrams(NaN), 'kgToGrams: NaN rejected');
ok(assertQty(100) === B(100) && assertQty(B(7)) === B(7), 'assertQty: int number and BigInt accepted');
throws(() => assertQty(100.5), 'assertQty: fractional qty rejected');
throws(() => assertQty(-5), 'assertQty: negative rejected when unsigned');
ok(assertQty(-5, 'qty', { signed: true }) === B(-5), 'assertQty: negative accepted when signed (ADJUST)');
throws(() => assertQty('5'), 'assertQty: string rejected');

/* ---------- EXACT cost allocation (pure — the money-critical core) ---------- */
{
  // A ₹1000 (100000 paise) lot of 1000 g — true price 100 paise/g... make it
  // deliberately INDIVISIBLE: lotCost 100000 / 3 units → 33333.33.. per unit.
  const lot = { lotCostPaise: B(100000), qtyIn: B(3) };
  let cum = 0n, sum = 0n;
  for (let i = 0; i < 3; i++) {
    const c = proportionalCostPaise({ ...lot, consumedQtyBefore: cum, qty: B(1) });
    sum += c;
    cum += 1n;
  }
  ok(sum === B(100000), 'cost: consuming a 3-unit lot unit-by-unit sums EXACTLY to lot cost (no paise rot)');
  // 2.5 kg (2500 g) from a ₹812.50 (81250 paise) lot → 3250×2.5 = 81250×2500/2500... use grams: cost of 2500g from a lot qtyIn 25000, cost 81250000 → 8125000
  const feed = { lotCostPaise: B(81250000), qtyIn: B(25000) };
  ok(proportionalCostPaise({ ...feed, consumedQtyBefore: 0n, qty: B(2500) }) === B(8125000), 'cost: 2.5 kg of ₹812.50/25 kg lot = ₹812.50/10 exactly');
  // Half-up behavior of truncating prefix: remainder lands on the LAST unit.
  const odd = { lotCostPaise: B(100), qtyIn: B(3) };
  const c1 = proportionalCostPaise({ ...odd, consumedQtyBefore: 0n, qty: B(1) });
  const c2 = proportionalCostPaise({ ...odd, consumedQtyBefore: B(1), qty: B(1) });
  const c3 = proportionalCostPaise({ ...odd, consumedQtyBefore: B(2), qty: B(1) });
  ok(c1 + c2 + c3 === B(100) && c3 === B(34), 'cost: remainder absorbed by the final unit (33+33+34=100)');
  ok(proportionalCostPaise({ lotCostPaise: B(500), qtyIn: 0n, consumedQtyBefore: 0n, qty: B(1) }) === 0n, 'cost: zero qtyIn lot never divides by zero');
  ok(proportionalCostPaise({ lotCostPaise: 0n, qtyIn: B(10), consumedQtyBefore: 0n, qty: B(5) }) === 0n, 'cost: nil-cost lot → zero-cost moves');
  // Remaining value == lotCost − Σ consuming costs, and matches proportional value exactly.
  const moves3 = [
    { lotId: 1, kind: 'OUT', qty: B(1), costPaise: c1 },
    { lotId: 1, kind: 'OUT', qty: B(1), costPaise: c2 },
  ];
  ok(lotRemainingValuePaise(B(100), moves3) === B(34), 'value: remaining value = lotCost − Σ consuming costs (exact)');
  ok(priorConsumedByLot(moves3).get(1).qty === B(2) && priorConsumedByLot(moves3).get(1).cost === B(66), 'value: prior aggregates expose consumed qty+cost');
}

/* ---------- derived on-hand (pure) ---------- */
const lots = [
  { id: 1, kind: 'FEED', itemCode: 'FEED-STARTER', itemName: 'Starter', unit: 'GRAM', qtyIn: B(1000), lotCostPaise: B(300000), expiryDate: null, receivedAt: day(-10) },
  { id: 2, kind: 'FEED', itemCode: 'FEED-STARTER', itemName: 'Starter', unit: 'GRAM', qtyIn: B(2000), lotCostPaise: B(500000), expiryDate: null, receivedAt: day(-5) },
  { id: 3, kind: 'EGG', itemCode: 'EGG-DAILY', itemName: 'Eggs', unit: 'PIECE', qtyIn: B(120), lotCostPaise: B(0), expiryDate: null, receivedAt: day(-1) },
];
const moves = [
  { lotId: 1, kind: 'IN', qty: B(1000), costPaise: B(300000) },
  { lotId: 1, kind: 'OUT', qty: B(400), costPaise: B(120000) },
  { lotId: 1, kind: 'WASTE', qty: B(50), costPaise: B(15000) },
  { lotId: 1, kind: 'ADJUST', qty: B(-20), costPaise: B(-6000) },
  { lotId: 2, kind: 'IN', qty: B(2000), costPaise: B(500000) },
  { lotId: 3, kind: 'IN', qty: B(120), costPaise: B(0) },
  { lotId: 3, kind: 'WASTE', qty: B(7), costPaise: B(0) },
  { lotId: 99, kind: 'IN', qty: B(999), costPaise: B(0) }, // foreign lot must be ignored
];
const onHand = onHandByLot(lots, moves);
ok(onHand.get(1) === B(530), 'onHandByLot: IN − OUT − WASTE + signed ADJUST (1000−400−50−20=530)');
ok(onHand.get(2) === B(2000) && onHand.get(3) === B(113), 'onHandByLot: untouched lot = IN; egg lot IN − WASTE (120−7=113)');
ok(onHand.get(99) === undefined, 'onHandByLot: foreign lot ignored');
throws(() => onHandByLot(lots, [{ lotId: 1, kind: 'X', qty: B(1) }]), 'onHandByLot: unknown move kind rejected');

const items = summarizeByItem(lots, onHand, moves);
const starter = items.find((i) => i.itemCode === 'FEED-STARTER');
const eggs = items.find((i) => i.itemCode === 'EGG-DAILY');
ok(starter.onHand === B(2530), 'summarizeByItem: on-hand summed across lots');
ok(starter.valuePaise === B(300000) - B(120000) - B(15000) + B(6000) + B(500000), 'summarizeByItem: value = lotCost − consuming costs (adjust adds back)');
ok(eggs.valuePaise === 0n, 'summarizeByItem: nil-cost egg lot values to 0');

/* ---------- consumption planning (pure) ---------- */
// FIFO: oldest received first; cost assigned per move at creation, not here.
{
  const feedLots = [
    { id: 1, kind: 'FEED', itemCode: 'F', unit: 'GRAM', qtyIn: B(1000), lotCostPaise: B(300000), expiryDate: null, receivedAt: day(-10) },
    { id: 2, kind: 'FEED', itemCode: 'F', unit: 'GRAM', qtyIn: B(2000), lotCostPaise: B(500000), expiryDate: null, receivedAt: day(-5) },
    { id: 3, kind: 'FEED', itemCode: 'F', unit: 'GRAM', qtyIn: B(500), lotCostPaise: B(200000), expiryDate: null, receivedAt: day(-2) },
  ];
  const oh = new Map([[1, B(1000)], [2, B(2000)], [3, B(500)]]);
  const p1 = planConsumption({ lots: feedLots, onHand: oh, lotKind: 'FEED', qtyNeeded: B(2500) });
  ok(p1.allocations.length === 2 && p1.allocations[0].lotId === 1 && p1.allocations[0].qty === B(1000) && p1.allocations[1].lotId === 2 && p1.allocations[1].qty === B(1500), 'planConsumption: FIFO oldest-first across lots');
  ok(p1.shortfall === 0n, 'planConsumption: fully covered → shortfall 0');
  const p2 = planConsumption({ lots: feedLots, onHand: oh, lotKind: 'FEED', qtyNeeded: B(4000) });
  ok(p2.allocations.length === 3 && p2.shortfall === B(500), 'planConsumption: shortfall returned, never thrown');
  const p3 = planConsumption({ lots: feedLots, onHand: oh, lotKind: 'FEED', qtyNeeded: B(2500) });
  ok(JSON.stringify(p1.allocations.map((a) => [a.lotId, String(a.qty)])) === JSON.stringify(p3.allocations.map((a) => [a.lotId, String(a.qty)])), 'planConsumption: deterministic (idempotent planning)');
}

// FEFO: earliest expiry first regardless of received order; ties → oldest received.
{
  const vaxLots = [
    { id: 11, kind: 'VACCINE', itemCode: 'V', unit: 'DOSE', qtyIn: B(10), lotCostPaise: B(12000), expiryDate: day(60), receivedAt: day(-30) },
    { id: 12, kind: 'VACCINE', itemCode: 'V', unit: 'DOSE', qtyIn: B(5), lotCostPaise: B(5000), expiryDate: day(15), receivedAt: day(-2) },
    { id: 13, kind: 'VACCINE', itemCode: 'V', unit: 'DOSE', qtyIn: B(3), lotCostPaise: B(2400), expiryDate: day(30), receivedAt: day(-20) },
  ];
  const oh = new Map([[11, B(10)], [12, B(5)], [13, B(3)]]);
  const p = planConsumption({ lots: vaxLots, onHand: oh, lotKind: 'VACCINE', qtyNeeded: B(6) });
  ok(p.allocations[0].lotId === 12 && p.allocations[0].qty === B(5), 'planConsumption: FEFO earliest expiry first (received order irrelevant)');
  ok(p.allocations[1].lotId === 13 && p.allocations[1].qty === B(1), 'planConsumption: remainder flows to next-earliest expiry');
  // Expired lot is blocked from consumption and reported, not silently consumed.
  const expiredLots = [
    { id: 21, kind: 'MEDICINE', itemCode: 'M', unit: 'TABLET', qtyIn: B(50), lotCostPaise: B(10000), expiryDate: day(-5), receivedAt: day(-40) },
    { id: 22, kind: 'MEDICINE', itemCode: 'M', unit: 'TABLET', qtyIn: B(10), lotCostPaise: B(3000), expiryDate: day(90), receivedAt: day(-1) },
  ];
  const oh2 = new Map([[21, B(50)], [22, B(10)]]);
  const p2 = planConsumption({ lots: expiredLots, onHand: oh2, lotKind: 'MEDICINE', qtyNeeded: B(4) });
  ok(p2.allocations.length === 1 && p2.allocations[0].lotId === 22, 'planConsumption: expired lot NOT silently consumed (FEFO)');
  ok(p2.expiredBlocked.length === 1 && p2.expiredBlocked[0].lotId === 21 && p2.expiredBlocked[0].onHand === B(50), 'planConsumption: expired lot reported in expiredBlocked');
  // null expiry consumes last.
  const noExp = [
    { id: 31, kind: 'VACCINE', itemCode: 'V2', unit: 'DOSE', qtyIn: B(5), lotCostPaise: B(500), expiryDate: null, receivedAt: day(-90) },
    { id: 32, kind: 'VACCINE', itemCode: 'V2', unit: 'DOSE', qtyIn: B(5), lotCostPaise: B(500), expiryDate: day(10), receivedAt: day(-1) },
  ];
  const oh3 = new Map([[31, B(5)], [32, B(5)]]);
  const p3 = planConsumption({ lots: noExp, onHand: oh3, lotKind: 'VACCINE', qtyNeeded: B(5) });
  ok(p3.allocations[0].lotId === 32, 'planConsumption: null-expiry lot consumed last');
}

// EGG newest-first (eggs don't store).
{
  const eggLots = [
    { id: 41, kind: 'EGG', itemCode: 'EGG-DAILY', unit: 'PIECE', qtyIn: B(100), lotCostPaise: B(0), expiryDate: null, receivedAt: day(-5) },
    { id: 42, kind: 'EGG', itemCode: 'EGG-DAILY', unit: 'PIECE', qtyIn: B(80), lotCostPaise: B(0), expiryDate: null, receivedAt: day(-1) },
  ];
  const oh = new Map([[41, B(100)], [42, B(80)]]);
  const p = planConsumption({ lots: eggLots, onHand: oh, lotKind: 'EGG', qtyNeeded: B(90) });
  ok(p.allocations[0].lotId === 42 && p.allocations[0].qty === B(80) && p.allocations[1].lotId === 41 && p.allocations[1].qty === B(10), 'planConsumption: EGG newest-first');
}

/* ---------- manual move validation (pure) ---------- */
const lot = { id: 1, kind: 'FEED', itemCode: 'F', unit: 'GRAM', onHand: B(100), expiryDate: null };
throws(() => validateManualMove({ lot, kind: 'IN', qty: 5, memo: 'x' }), 'validateManualMove: IN is not a manual kind (stock-in = record a purchase lot)');
throws(() => validateManualMove({ lot, kind: 'OUT', qty: 0, memo: 'x' }), 'validateManualMove: zero qty rejected');
throws(() => validateManualMove({ lot, kind: 'OUT', qty: 101, memo: 'shed feeding' }), 'validateManualMove: OUT beyond on-hand rejected (STOCK_INSUFFICIENT)', 'STOCK_INSUFFICIENT');
throws(() => validateManualMove({ lot, kind: 'OUT', qty: 5, memo: '  ' }), 'validateManualMove: OUT without memo rejected', 'STOCK_MEMO');
throws(() => validateManualMove({ lot, kind: 'OUT', qty: -5, memo: 'x' }), 'validateManualMove: negative OUT rejected');
throws(() => validateManualMove({ lot, kind: 'WASTE', qty: 5, memo: '' }), 'validateManualMove: WASTE without memo rejected', 'STOCK_MEMO');
throws(() => validateManualMove({ lot, kind: 'ADJUST', qty: 0, memo: 'x' }), 'validateManualMove: ADJUST zero rejected');
throws(() => validateManualMove({ lot, kind: 'ADJUST', qty: 5, memo: null }), 'validateManualMove: ADJUST without memo rejected', 'STOCK_MEMO');
throws(() => validateManualMove({ lot, kind: 'ADJUST', qty: -101, memo: 'count day' }), 'validateManualMove: ADJUST below zero rejected', 'STOCK_INSUFFICIENT');
const okAdj = validateManualMove({ lot, kind: 'ADJUST', qty: -3, memo: ' physical count day ' });
ok(okAdj.qty === B(-3) && okAdj.memo === 'physical count day', 'validateManualMove: signed ADJUST with trimmed memo ok');
const okOut = validateManualMove({ lot, kind: 'OUT', qty: 40, memo: 'shed feeding' });
ok(okOut.qty === B(40), 'validateManualMove: valid OUT ok');
const expLot = { id: 2, kind: 'MEDICINE', itemCode: 'M', unit: 'TABLET', onHand: B(50), expiryDate: day(-3) };
throws(() => validateManualMove({ lot: expLot, kind: 'OUT', qty: 5, memo: 'treatment' }), 'validateManualMove: consuming EXPIRED lot via OUT rejected', 'STOCK_EXPIRED');
const okWaste = validateManualMove({ lot: expLot, kind: 'WASTE', qty: 50, memo: 'expired vials' });
ok(okWaste.qty === B(50), 'validateManualMove: expired lot routes through WASTE');

/* ---------- posting classification (pure, skills/accounts event map) ---------- */
const bal = (lines) => lines.reduce((a, l) => a + l.debitPaise - l.creditPaise, 0n);
{
  const inFeed = postingLinesForMove({ moveKind: 'IN', lotKind: 'FEED', costPaise: B(250000), memo: 'purchase' });
  ok(inFeed && inFeed[0].accountCode === '1100' && inFeed[0].debitPaise === B(250000) && inFeed[1].accountCode === '2020' && inFeed[1].creditPaise === B(250000), 'posting: stock-in FEED → debit 1100 / credit 2020');
  ok(bal(inFeed) === 0n, 'posting: stock-in pair balanced');
  ok(postingLinesForMove({ moveKind: 'IN', lotKind: 'VACCINE', costPaise: B(12000) })[0].accountCode === '1120', 'posting: stock-in VACCINE → 1120');
  ok(postingLinesForMove({ moveKind: 'OUT', lotKind: 'FEED', costPaise: B(425000) }).map((l) => l.accountCode).join() === '5020,1100', 'posting: feed consumption → 5020/1100');
  ok(postingLinesForMove({ moveKind: 'OUT', lotKind: 'MEDICINE', costPaise: B(900) })[0].accountCode === '5030', 'posting: medicine consumption → 5030');
  ok(postingLinesForMove({ moveKind: 'OUT', lotKind: 'VACCINE', costPaise: B(6200) })[0].accountCode === '5040', 'posting: vaccine consumption → 5040');
  ok(postingLinesForMove({ moveKind: 'WASTE', lotKind: 'MEDICINE', costPaise: B(400) }).map((l) => l.accountCode).join() === '5030,1110', 'posting: waste posts to kind expense / inventory');
  ok(postingLinesForMove({ moveKind: 'OUT', lotKind: 'EGG', costPaise: B(500) }) === null, 'posting: egg OUT never posts (Phase D valuation decision)');
  ok(postingLinesForMove({ moveKind: 'IN', lotKind: 'EGG', costPaise: B(0) }) === null, 'posting: nil-cost egg IN → no journal entry');
  ok(postingLinesForMove({ moveKind: 'OUT', lotKind: 'FEED', costPaise: B(0) }) === null, 'posting: zero cost → no entry (never a 0/0 entry)');
  const up = postingLinesForMove({ moveKind: 'ADJUST', lotKind: 'FEED', costPaise: B(5000), memo: 'count found' });
  ok(up && up[0].accountCode === '1100' && up[1].accountCode === '5020' && bal(up) === 0n, 'posting: ADJUST found-stock → 1100 debit / 5020 credit');
  const down = postingLinesForMove({ moveKind: 'ADJUST', lotKind: 'VACCINE', costPaise: B(-3000), memo: 'count short' });
  ok(down && down[0].accountCode === '5040' && down[1].accountCode === '1120' && bal(down) === 0n, 'posting: ADJUST shrink → 5040 debit / 1120 credit');
  throws(() => postingLinesForMove({ moveKind: 'X', lotKind: 'FEED', costPaise: B(1) }), 'posting: unknown move kind rejected');
  throws(() => postingLinesForMove({ moveKind: 'IN', lotKind: 'PETROL', costPaise: B(1) }), 'posting: unknown lot kind rejected');
  throws(() => postingLinesForMove({ moveKind: 'IN', lotKind: 'FEED', costPaise: 1.5 }), 'posting: fractional paise rejected');
  ok(buildAggregatedPosting({ moveKind: 'OUT', lotKind: 'FEED', totalCostPaise: B(425000) }).length === 2, 'posting glue: aggregated generator posting = one balanced pair');
  ok(buildMovePosting({ moveKind: 'WASTE', lotKind: 'EGG', costPaise: B(0) }) === null, 'posting glue: nil-cost egg waste is subledger-only');
}

/* ---------- usage series for reorder engine (pure) ---------- */
{
  const ul = [{ id: 1, itemCode: 'F' }, { id: 2, itemCode: 'V' }];
  const today = new Date();
  const um = [
    { lotId: 1, kind: 'OUT', qty: B(600), date: today },
    { lotId: 1, kind: 'OUT', qty: B(400), date: new Date(today.getTime() - 86400000) },
    { lotId: 2, kind: 'OUT', qty: B(2), date: today },
    { lotId: 2, kind: 'IN', qty: B(50), date: today },
    { lotId: 1, kind: 'OUT', qty: B(100), date: new Date(today.getTime() - 40 * 86400000) }, // outside window
  ];
  const usage = usageByItemFromMoves({ moves: um, lots: ul, lookbackDays: 28, today });
  const f = usage.F.map((s) => s.qtyUsedBase);
  ok(usage.F.length === 2 && f[0] === 600 && f[1] === 400, 'usageByItemFromMoves: OUT moves grouped per item/day, IN and old rows excluded');
  ok(usage.V[0].qtyUsedBase === 2, 'usageByItemFromMoves: second item keyed correctly');
}

/* ---------- integration (optional, SQLite only) ---------- */
const url = process.env.DATABASE_URL || '';
if (url.startsWith('file:')) {
  const { execSync } = await import('child_process');
  const { PrismaClient } = await import('@prisma/client');
  execSync('npx prisma db push --skip-generate', { stdio: 'pipe' });
  const db = new PrismaClient({ datasources: { db: { url } } });
  const farm = await db.farm.create({ data: { name: `inventory-test-${Date.now()}` } });
  const actor = 'tester';
  try {
    // Feed lots: A 1000g lotCost ₹3000 (10d old), B 2000g lotCost ₹5000 (5d old).
    const mkLot = async (data) => {
      const lot = await db.stockLot.create({ data: { farmId: farm.id, ...data } });
      const move = await db.stockMove.create({ data: { farmId: farm.id, lotId: lot.id, kind: 'IN', qty: lot.qtyIn, costPaise: lot.lotCostPaise, sourceType: 'MANUAL', actor } });
      // Mirror the purchase route: the IN move posts debit inventory / credit 2020.
      const lines = postingLinesForMove({ moveKind: 'IN', lotKind: lot.kind, costPaise: BigInt(lot.lotCostPaise) });
      if (lines) await postEntry(db, { farmId: farm.id, memo: `Stock purchase — lot ${lot.lotNo || `#${lot.id}`}`, sourceType: 'STOCK_MOVE', sourceId: move.id, actor, lines });
      return lot;
    };
    const lotA = await mkLot({ kind: 'FEED', itemCode: 'FEED-STARTER', itemName: 'Starter', unit: 'GRAM', qtyIn: B(1000), lotCostPaise: B(300000), receivedAt: day(-10), supplierName: 'S1', lotNo: 'A1' });
    const lotB = await mkLot({ kind: 'FEED', itemCode: 'FEED-STARTER', itemName: 'Starter', unit: 'GRAM', qtyIn: B(2000), lotCostPaise: B(500000), receivedAt: day(-5), supplierName: 'S2', lotNo: 'B1' });

    const flock = { id: 555, code: 'TEST-F1' };
    const entry = { id: 9001, dayNumber: 5, feedKg: 1.5, date: new Date() };
    const g1 = await generateMovesForDailyEntry(db, { farmId: farm.id, entry, flock, actor });
    ok(g1.generated === true && g1.movesCount === 2, 'generator: daily feed 1.5kg → 2 FIFO lots (A 1000g + B 500g)');
    // A: 1000g of a 300000p/1000g lot = 300000. B: 500g of 500000p/2000g = 125000. Total 425000.
    ok(g1.costPaise === B(425000), 'generator: FIFO cost exact (300000 + 125000 = 425000 paise)');
    const je1 = await db.journalEntry.findUnique({ where: { id: g1.journalEntryId }, include: { lines: true } });
    ok(je1 && je1.status === 'POSTED' && je1.lines.reduce((a, l) => a + BigInt(l.debitPaise) - BigInt(l.creditPaise), 0n) === 0n, 'generator: consumption journal balanced (5020/1100)');
    ok(je1.lines.some((l) => l.accountCode === '5020' && BigInt(l.debitPaise) === B(425000)) && je1.lines.some((l) => l.accountCode === '1100' && BigInt(l.creditPaise) === B(425000)), 'generator: posting pair 5020 debit / 1100 credit');
    const movesA = await db.stockMove.findMany({ where: { farmId: farm.id, sourceKey: g1.sourceKey } });
    ok(movesA.length === 2 && movesA.every((m) => m.kind === 'OUT' && m.sourceType === 'DAILY_ENTRY' && m.sourceId === 9001), 'generator: moves carry sourceType/sourceId/sourceKey');
    const costSumA = movesA.reduce((a, m) => a + BigInt(m.costPaise), 0n);
    ok(costSumA === B(425000), 'generator: per-move costPaise sums to the posting total');

    // Idempotent: re-run AND delete+recreate of the source row both skip.
    const g2 = await generateMovesForDailyEntry(db, { farmId: farm.id, entry, flock, actor });
    ok(g2.generated === false && g2.reason === 'ALREADY_GENERATED', 'generator: re-run skips (no double-post)');
    const recreated = { id: 9002, dayNumber: 5, feedKg: 1.5, date: new Date() }; // same flock+day, NEW id after delete+recreate
    const g3 = await generateMovesForDailyEntry(db, { farmId: farm.id, entry: recreated, flock, actor });
    ok(g3.generated === false && g3.reason === 'ALREADY_GENERATED', 'generator: semantic sourceKey survives delete+recreate');
    ok(await db.stockMove.count({ where: { farmId: farm.id, sourceKey: g1.sourceKey } }) === 2, 'generator: still exactly 2 moves after re-runs');

    // A day far beyond recorded stock: consume what real lots cover, surface the
    // shortfall + gap log — never invent stock, never block the operation.
    const entry6 = { id: 9003, dayNumber: 6, feedKg: 100, date: new Date() };
    const g4 = await generateMovesForDailyEntry(db, { farmId: farm.id, entry: entry6, flock, actor });
    ok(g4.generated === true && g4.movesCount === 1 && g4.shortfall === B(98500), 'generator: partial cover consumes 1500g, shortfall 98500g surfaced');
    ok(g4.costPaise === B(375000), 'generator: remainder of lot B costed exactly (500000−125000=375000)');
    ok(await db.activityLog.count({ where: { farmId: farm.id, action: 'erp.stock.gap' } }) >= 1, 'generator: stock gap audited');

    // Vaccine FEFO: W (5 @₹50, exp 30d) before V (10 @₹120, exp 60d); expired E blocked.
    const lotV = await mkLot({ kind: 'VACCINE', itemCode: 'VACC-NDV', itemName: 'NDV', unit: 'DOSE', qtyIn: B(10), lotCostPaise: B(12000), receivedAt: day(-30), expiryDate: day(60), lotNo: 'V1' });
    const lotW = await mkLot({ kind: 'VACCINE', itemCode: 'VACC-NDV', itemName: 'NDV', unit: 'DOSE', qtyIn: B(5), lotCostPaise: B(5000), receivedAt: day(-2), expiryDate: day(30), lotNo: 'W1' });
    await mkLot({ kind: 'VACCINE', itemCode: 'VACC-NDV', itemName: 'NDV', unit: 'DOSE', qtyIn: B(3), lotCostPaise: B(2400), receivedAt: day(-40), expiryDate: day(-3), lotNo: 'E1' }); // expired
    const task = { id: 777, dayNumber: 9, vaccine: 'NDV' };
    const v1 = await generateMovesForVaccineTask(db, { farmId: farm.id, task, flock, dosesUsed: 6, itemCode: 'VACC-NDV', actor });
    ok(v1.generated === true && v1.movesCount === 2, 'generator: vaccine 6 doses → FEFO 2 lots (W 5 + V 1)');
    ok(v1.costPaise === B(5000 + 1200) && v1.costPaise === B(6200), 'generator: FEFO cost exact (5000 + 1200 = 6200 paise)');
    ok(v1.expiredBlocked.length === 1, 'generator: expired lot blocked from FEFO consumption');
    const v2 = await generateMovesForVaccineTask(db, { farmId: farm.id, task, flock, dosesUsed: 6, itemCode: 'VACC-NDV', actor });
    ok(v2.generated === false && v2.reason === 'ALREADY_GENERATED', 'generator: vaccine re-run skips');
    const vje = await db.journalEntry.findUnique({ where: { id: v1.journalEntryId }, include: { lines: true } });
    ok(vje && vje.lines.some((l) => l.accountCode === '5040' && BigInt(l.debitPaise) === B(6200)), 'generator: vaccine cost posts 5040/1120');

    // Egg record → nil-cost lot + IN + WASTE(broken), NO journal entry.
    const jeCountBefore = await db.journalEntry.count({ where: { farmId: farm.id } });
    const rec = { id: 888, collected: 120, broken: 7, date: new Date() };
    const e1 = await generateMovesForEggRecord(db, { farmId: farm.id, record: rec, actor });
    ok(e1.generated === true && e1.movesCount === 2, 'generator: egg record → IN + WASTE(broken)');
    const eggLot = await db.stockLot.findUnique({ where: { id: e1.lotId } });
    ok(eggLot.kind === 'EGG' && BigInt(eggLot.lotCostPaise) === 0n && BigInt(eggLot.qtyIn) === B(120), 'generator: egg production lot nil-cost, qtyIn = collected');
    ok(await db.journalEntry.count({ where: { farmId: farm.id } }) === jeCountBefore, 'generator: nil-cost egg production posts NOTHING to GL');
    const eggMoves = await db.stockMove.findMany({ where: { lotId: e1.lotId } });
    const eggOnHand = onHandByLot([eggLot], eggMoves).get(eggLot.id);
    ok(eggOnHand === B(113), 'generator: egg on-hand = collected − broken (120−7=113)');

    // Derived on-hand over all real rows matches every generator's math.
    const allLots = await db.stockLot.findMany({ where: { farmId: farm.id } });
    const allMoves = await db.stockMove.findMany({ where: { farmId: farm.id } });
    const realOnHand = onHandByLot(allLots, allMoves);
    ok(realOnHand.get(lotA.id) === 0n, 'on-hand: feed lot A fully consumed (1000−1000=0)');
    ok(realOnHand.get(lotB.id) === 0n, 'on-hand: feed lot B fully consumed after partial-cover day (2000−500−1500=0)');
    ok(realOnHand.get(lotV.id) === B(9), 'on-hand: vaccine lot V has 9 doses left (10−1)');
    ok(realOnHand.get(lotW.id) === 0n, 'on-hand: vaccine lot W fully consumed (FEFO)');

    // EXACT cost reconciliation: Σ per-lot consuming costs == lotCostPaise.
    const reconcile = (lotId) => {
      const c = allMoves.filter((m) => m.lotId === lotId && m.kind !== 'IN').reduce((a, m) => a + BigInt(m.costPaise), 0n);
      return c;
    };
    ok(reconcile(lotA.id) === BigInt(lotA.lotCostPaise), 'reconcile: lot A consuming costs == lot cost EXACTLY');
    ok(reconcile(lotB.id) === BigInt(lotB.lotCostPaise), 'reconcile: lot B consuming costs == lot cost EXACTLY (incl. partial-cover day)');
    ok(reconcile(lotW.id) === BigInt(lotW.lotCostPaise), 'reconcile: lot W consuming costs == lot cost EXACTLY (FEFO)');
    // Stock value report == GL inventory accounts (1100+1110+1120+1130 balances).
    const summary = summarizeByItem(allLots, realOnHand, allMoves);
    const stockValue = summary.reduce((a, i) => a + i.valuePaise, 0n);
    const tb = await trialBalance(db, farm.id);
    const invAcct = tb.accounts.filter((a) => ['1100', '1110', '1120', '1130'].includes(a.accountCode)).reduce((a, x) => a + x.balancePaise, 0n);
    ok(stockValue === invAcct, `reconcile: stock value ${stockValue} == GL inventory ${invAcct} (subledger↔GL tie-out)`);
    ok(tb.balanced, 'integration: farm trial balance balanced (IN + consumption postings)');

    // Manual OUT beyond stock must be impossible through the lib too.
    throws(() => validateManualMove({ lot: { ...lotB, onHand: realOnHand.get(lotB.id) }, kind: 'OUT', qty: 999999, memo: 'x' }), 'integration: manual OUT beyond derived on-hand rejected');

    // Farm delete cascades both ERP tables.
    await db.farm.delete({ where: { id: farm.id } });
    ok(await db.stockLot.count({ where: { farmId: farm.id } }) === 0 && await db.stockMove.count({ where: { farmId: farm.id } }) === 0, 'integration: farm delete cascades stock tables');
  } finally {
    await db.farm.delete({ where: { id: farm.id } }).catch(() => {});
    await db.$disconnect();
  }
  console.log('ok: integration lane completed (SQLite)');
} else {
  console.log('ok: integration lane skipped (no DATABASE_URL) — pure lanes only');
}

if (fail > 0) { console.error(`\n${fail} test(s) FAILED`); process.exit(1); }
console.log('\nALL INVENTORY TESTS PASSED');
