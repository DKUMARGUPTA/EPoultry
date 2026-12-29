// ERP Phase C+D accounting tests (run: node scripts/test-accounting.mjs)
// Pure parts always run (CI-safe, DB-free): splitPaise exactness, allocation
// validation, derived bill status, auto-allocation, party balances, ageing,
// settlement gap gate + compound-entry builder, tax-rate resolution + stream
// split, sale posting, P&L / balance-sheet classification, period gate.
// Integration with a real SQLite database runs only when DATABASE_URL is set —
// CI runs without it and skips (mirrors test-ledger.mjs / test-inventory.mjs).
import {
  splitPaise, toPaise,
} from '../lib/money.js';
import {
  validateAllocations, deriveBillStatus, autoAllocate, partyBalances, allocatedByBill,
  ageingBuckets, controlAccountForParty, AccountingError,
} from '../lib/accounting/parties.js';
import {
  settlementGaps, buildSettlementLines, settlementNetPaise, FARMER_PAYABLE_CODE,
} from '../lib/accounting/settlement.js';
import {
  resolveTaxRate, splitTax, buildSalePosting, classifyAccountCode, pnlFromTrialBalance,
  balanceSheetFromTrialBalance, InvoiceError,
} from '../lib/accounting/invoice.js';
import {
  yearMonthOf, assertPeriodOpen, assertYearMonth, PeriodError,
} from '../lib/accounting/period.js';
import { postEntry, trialBalance, LedgerError, SOURCE_TYPES } from '../lib/ledger/postEntry.js';
import { buildInvoice, nextInvoiceNo } from '../lib/gst.js';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
const throws = (fn, name, code, Err = AccountingError) => {
  try { fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch (e) {
    if (code && !(e instanceof Err && e.code === code)) { console.error('FAIL:', name, `(wrong error: ${e.code || e.constructor.name}: ${e.message})`); fail++; }
    else console.log('ok:', name);
  }
};
const B = (n) => BigInt(n);

/* ---------- splitPaise (the CGST/SGST exactness core) ---------- */
{
  const parts = splitPaise(B(7), [0.333, 0.333, 0.334]);
  ok(parts.reduce((a, b) => a + b, 0n) === B(7), 'splitPaise: parts sum EXACTLY to the whole');
  ok(parts[2] === B(3), 'splitPaise: largest remainder gets the leftover paise');
  ok(splitPaise(B(101), [1, 1]).join(',') === '51,50', 'splitPaise: odd paise split 51/50');
  ok(splitPaise(B(-101), [1, 1]).join(',') === '-51,-50', 'splitPaise: negative totals keep sign');
  ok(splitPaise(B(1), [1, 1, 1]).join(',') === '1,0,0', 'splitPaise: 1 paise across 3 parts stays exact');
  throws(() => splitPaise(B(100), [0, 0]), 'splitPaise: zero weights rejected', null, TypeError);
  throws(() => splitPaise('100', [1]), 'splitPaise: non-paise total rejected', null, TypeError);
}

/* ---------- payment allocations ---------- */
{
  const outstanding = new Map([[1, B(50000)], [2, B(30000)]]);
  const a = validateAllocations({ amountPaise: B(60000), allocations: [{ billId: 1, amountPaise: B(50000) }, { billId: 2, amountPaise: B(10000) }], outstandingByBill: outstanding });
  ok(a.length === 2 && a[1].amountPaise === B(10000), 'allocations: multi-bill settlement normalized');
  throws(() => validateAllocations({ amountPaise: B(90000), allocations: [{ billId: 1, amountPaise: B(50000) }, { billId: 2, amountPaise: B(30000) }], outstandingByBill: outstanding }), 'allocations: Σ ≠ amount rejected', 'ACCOUNTING_ALLOC');
  throws(() => validateAllocations({ amountPaise: B(60000), allocations: [{ billId: 1, amountPaise: B(60000) }], outstandingByBill: outstanding }), 'allocations: over-allocation rejected (no silent advance)', 'ACCOUNTING_OVERPAY');
  throws(() => validateAllocations({ amountPaise: B(100), allocations: [{ billId: 1, amountPaise: B(50) }, { billId: 1, amountPaise: B(50) }], outstandingByBill: outstanding }), 'allocations: duplicate bill rejected', 'ACCOUNTING_ALLOC');
  throws(() => validateAllocations({ amountPaise: B(100), allocations: [{ billId: 99, amountPaise: B(100) }], outstandingByBill: outstanding }), 'allocations: foreign bill rejected', 'ACCOUNTING_ALLOC');
  throws(() => validateAllocations({ amountPaise: B(100), allocations: [] , outstandingByBill: outstanding }), 'allocations: empty rejected', 'ACCOUNTING_ALLOC');
  ok(deriveBillStatus({ totalPaise: B(1000), allocatedPaise: 0n }) === 'OPEN', 'status: no allocation = OPEN');
  ok(deriveBillStatus({ totalPaise: B(1000), allocatedPaise: B(400) }) === 'PARTIAL', 'status: partial allocation = PARTIAL');
  ok(deriveBillStatus({ totalPaise: B(1000), allocatedPaise: B(1000) }) === 'PAID', 'status: full allocation = PAID');

  const auto = autoAllocate({ amountPaise: B(60000), openBills: [{ id: 2, date: '2026-02-01', outstandingPaise: B(30000) }, { id: 1, date: '2026-01-01', outstandingPaise: B(50000) }] });
  ok(auto[0].billId === 1 && auto[0].amountPaise === B(50000), 'autoAllocate: oldest bill first');
  throws(() => autoAllocate({ amountPaise: B(90000), openBills: [{ id: 1, outstandingPaise: B(50000) }] }), 'autoAllocate: excess beyond open bills rejected', 'ACCOUNTING_OVERPAY');
}

/* ---------- party balances (payable-positive) ---------- */
{
  const parties = [{ id: 1, kind: 'VENDOR', name: 'Feeds', openingBalancePaise: B(10000) }, { id: 2, kind: 'FARMER', name: 'Ramesh', openingBalancePaise: B(-5000) }];
  const bills = [{ partyId: 1, totalPaise: B(50000) }, { partyId: 2, totalPaise: B(20000) }];
  const payments = [
    { partyId: 1, direction: 'OUT', amountPaise: B(20000), allocations: JSON.stringify([{ billId: 1, amountPaise: 20000 }]) },
    { partyId: 2, direction: 'IN', amountPaise: B(5000), allocations: '[]' },
  ];
  const rows = partyBalances({ parties, bills, payments });
  const vendor = rows.find((r) => r.id === 1);
  const farmer = rows.find((r) => r.id === 2);
  ok(vendor.payablePaise === B(40000), 'balances: vendor = 10000 opening + 50000 bill − 20000 payment');
  ok(farmer.payablePaise === B(20000), 'balances: farmer = −5000 advance + 20000 bill + 5000 recovery-IN');
  ok(allocatedByBill(payments).get(1) === B(20000), 'allocatedByBill: sums payment allocations per bill');
  ok(controlAccountForParty('FARMER') === '2010' && controlAccountForParty('VENDOR') === '2020' && controlAccountForParty('OTHER') === null, 'control accounts: 2010/2020 per map; OTHER none (recorded decision)');

  const age = ageingBuckets({ bills: [
    { id: 1, date: new Date(Date.now() - 10 * 86400000), outstandingPaise: B(1000) },
    { id: 2, date: new Date(Date.now() - 45 * 86400000), outstandingPaise: B(2000) },
    { id: 3, date: new Date(Date.now() - 75 * 86400000), outstandingPaise: B(4000) },
    { id: 4, date: new Date(Date.now() - 120 * 86400000), outstandingPaise: B(8000) },
    { id: 5, date: new Date(Date.now() - 5 * 86400000), outstandingPaise: 0n },
  ] });
  ok(age.d0_30 === B(1000) && age.d31_60 === B(2000) && age.d61_90 === B(4000) && age.d90p === B(8000), 'ageing: buckets by bill age; paid bills excluded');
  ok(age.totalPaise === B(15000), 'ageing: bucket total consistent');
}

/* ---------- settlement: gap gate + compound entry ---------- */
{
  const entries = Array.from({ length: 10 }, (_, i) => ({ dayNumber: i + 1 }));
  ok(settlementGaps({ entries, endDay: 10 }).length === 0, 'settlement: complete chain has no gaps');
  const gaps = settlementGaps({ entries: entries.slice(0, 7), endDay: 10 });
  ok(gaps.join(',') === '8,9,10', 'settlement: missing days listed (absent ≠ zero)');

  const lines = buildSettlementLines({ components: [
    { side: 'DEBIT', accountCode: '5050', description: 'bird share payable', amountPaise: B(500000) },
    { side: 'CREDIT', accountCode: '5020', description: 'feed recovery', amountPaise: B(120000) },
  ], farmerPartyName: 'Ramesh' });
  const sumD = lines.reduce((a, l) => a + l.debitPaise, 0n);
  const sumC = lines.reduce((a, l) => a + l.creditPaise, 0n);
  ok(sumD === sumC && sumD === B(500000), 'settlement: compound entry balances by construction');
  const pay = lines.find((l) => l.accountCode === FARMER_PAYABLE_CODE);
  ok(pay && pay.creditPaise === B(380000), 'settlement: farmer payable credit = net payable (500000 charge − 120000 recovery)');
  ok(settlementNetPaise(lines) === B(380000), 'settlement: net payable helper agrees');

  const flipped = buildSettlementLines({ components: [
    { side: 'DEBIT', accountCode: '5050', description: 'incentive', amountPaise: B(50000) },
    { side: 'CREDIT', accountCode: '5020', description: 'feed recovery', amountPaise: B(120000) },
  ] });
  const pay2 = flipped.find((l) => l.accountCode === FARMER_PAYABLE_CODE);
  ok(pay2 && pay2.debitPaise === B(70000), 'settlement: net recovery flips the payable leg (DR 2010)');
  ok(settlementNetPaise(flipped) === B(-70000), 'settlement: net helper reports the payable decrease as negative');

  throws(() => buildSettlementLines({ components: [] }), 'settlement: no components rejected', 'SETTLEMENT_EMPTY');
  throws(() => buildSettlementLines({ components: [{ side: 'CREDIT', accountCode: '2010', amountPaise: B(100) }] }), 'settlement: touching 2010 as component rejected', 'SETTLEMENT_COMPONENT');
  throws(() => buildSettlementLines({ components: [{ side: 'CREDIT', accountCode: 'abcd', amountPaise: B(100) }] }), 'settlement: free-text account rejected', 'SETTLEMENT_COMPONENT');
  throws(() => buildSettlementLines({ components: [{ side: 'CREDIT', accountCode: '4020', amountPaise: B(100) }, { side: 'DEBIT', accountCode: '5020', amountPaise: B(100) }] }), 'settlement: zero net rejected', 'SETTLEMENT_ZERO');
  throws(() => buildSettlementLines({ components: [{ side: 'UP', accountCode: '4020', amountPaise: B(100) }, { side: 'DEBIT', accountCode: '5020', amountPaise: B(60) }] }), 'settlement: bogus side rejected', 'SETTLEMENT_COMPONENT');
  ok(buildSettlementLines({ components: [{ side: 'DEBIT', accountCode: '5050', amountPaise: B(100) }] }).length === 2, 'settlement: single DEBIT component → CR 2010 balancing leg (always balances)');
}

/* ---------- GST: rate resolution, stream split, sale posting ---------- */
{
  const rates = [
    { code: 'BIRD_SALE', name: 'farm rate', ratePct: 5, hsnCode: '0105', active: true, farmId: 7, effectiveFrom: new Date('2026-01-01') },
    { code: 'BIRD_SALE', name: 'platform default', ratePct: 0, hsnCode: '0105', active: true, farmId: null, effectiveFrom: new Date('2026-01-01') },
    { code: 'BIRD_SALE', name: 'inactive', ratePct: 99, active: false, farmId: 7, effectiveFrom: new Date('2026-01-01') },
  ];
  const r1 = resolveTaxRate({ rates, code: 'BIRD_SALE', farmId: 7, date: new Date('2026-06-01') });
  ok(r1 && r1.ratePct === 5 && r1.farmId === 7, 'tax: farm-scoped row wins');
  const r2 = resolveTaxRate({ rates: rates.filter((x) => x.farmId === null), code: 'BIRD_SALE', farmId: 9, date: new Date('2026-06-01') });
  ok(r2 && r2.ratePct === 0, 'tax: platform default applies when farm has none');
  const r3 = resolveTaxRate({ rates, code: 'BIRD_SALE', farmId: 7, date: new Date('2025-12-31') });
  ok(r3 === null, 'tax: rate not yet effective → null (feature stays off, no guessing)');
  const r4 = resolveTaxRate({ rates: rates.filter((x) => !x.active || true), code: 'BIRD_SALE', farmId: 7, date: new Date('2026-06-01') });
  ok(r4.ratePct === 5, 'tax: inactive rows never selected');

  const s = splitTax({ taxPaise: B(101), taxStream: 'CGST_SGST' });
  ok(s.cgstPaise + s.sgstPaise === B(101), 'tax: CGST/SGST halves sum exactly (largest remainder)');
  const ig = splitTax({ taxPaise: B(101), taxStream: 'IGST' });
  ok(ig.igstPaise === B(101) && ig.cgstPaise === 0n, 'tax: IGST carries the whole');
  throws(() => splitTax({ taxPaise: B(100), taxStream: 'VAT' }), 'tax: bogus stream rejected (never inferred)', null, InvoiceError);

  const post = buildSalePosting({ grandPaise: B(10500), taxablePaise: B(10000), taxPaise: B(500) });
  ok(post.length === 3 && post[0].accountCode === '1010' && post[1].accountCode === '4020' && post[2].accountCode === '2100', 'sale posting: DR 1010 / CR 4020 + 2100 per accounts map');
  ok(post[0].debitPaise === post[1].creditPaise + post[2].creditPaise, 'sale posting: balanced');
  const zeroTax = buildSalePosting({ grandPaise: B(10000), taxablePaise: B(10000), taxPaise: 0n });
  ok(zeroTax.length === 2 && zeroTax.every((l) => l.accountCode !== '2100'), 'sale posting: nil-rated sale has no GST leg (no 0/0 noise)');
  throws(() => buildSalePosting({ grandPaise: B(100), taxablePaise: B(90), taxPaise: B(5) }), 'sale posting: non-composing totals rejected', null, InvoiceError);
}

/* ---------- invoice numbering (pure) ---------- */
ok(nextInvoiceNo('INV', '2026-12', 4) === 'INV-2026-12-0004', 'invoiceNo: deterministic per-farm sequence');
throws(() => nextInvoiceNo('INV', '2026-13', 1), 'invoiceNo: bogus month rejected', null, TypeError);

/* ---------- reports: classification + statements ---------- */
{
  ok(classifyAccountCode('1010') === 'ASSET' && classifyAccountCode('2020') === 'LIABILITY' && classifyAccountCode('3010') === 'EQUITY' && classifyAccountCode('4020') === 'INCOME' && classifyAccountCode('5020') === 'EXPENSE', 'classification: stable Phase A prefixes');
  const rows = [
    { accountCode: '4020', debitPaise: 0n, creditPaise: B(500000) },
    { accountCode: '5020', debitPaise: B(120000), creditPaise: 0n },
    { accountCode: '1010', debitPaise: B(380000), creditPaise: 0n },
  ];
  const pnl = pnlFromTrialBalance(rows);
  ok(pnl.totalIncomePaise === B(500000) && pnl.totalExpensePaise === B(120000) && pnl.netProfitPaise === B(380000), 'P&L: income − expense, non-P&L ignored');

  const bsRows = [
    // A fully balanced all-time ledger: capital → cash; cash sale with GST;
    // credit purchase; consumption. (A = L + E + result only holds for books
    // that balance globally — the fixture must be a real closed system.)
    { accountCode: '3010', debitPaise: 0n, creditPaise: B(50000) },   // owner capital
    { accountCode: '1010', debitPaise: B(60500), creditPaise: 0n },   // cash: 50000 + 10500 sale
    { accountCode: '4020', debitPaise: 0n, creditPaise: B(10000) },   // bird sales
    { accountCode: '2100', debitPaise: 0n, creditPaise: B(500) },     // GST output
    { accountCode: '1100', debitPaise: B(20000), creditPaise: B(20000) }, // feed bought on credit, consumed
    { accountCode: '2020', debitPaise: 0n, creditPaise: B(20000) },   // vendor payable
    { accountCode: '5020', debitPaise: B(20000), creditPaise: 0n },   // feed cost
  ];
  const bs = balanceSheetFromTrialBalance(bsRows, bsRows);
  ok(bs.totalAssetsPaise === B(60500) && bs.totalLiabilitiesPaise === B(20500) && bs.totalEquityPaise === B(50000) && bs.retainedResultPaise === B(-10000), 'balance sheet: sections net correctly (A 60500 = L 20500 + E 50000 + result −10000)');
  ok(bs.balanced === true, 'balance sheet: A = L + E + retained result holds');
  const broken = balanceSheetFromTrialBalance([{ accountCode: '1010', debitPaise: B(1), creditPaise: 0n }], [{ accountCode: '1010', debitPaise: B(1), creditPaise: 0n }]);
  ok(broken.balanced === false, 'balance sheet: unbalanced books flagged (red test, not silent)');
}

/* ---------- period gate (pure) ---------- */
{
  ok(yearMonthOf(new Date('2026-12-29T10:00:00Z')) === '2026-12', 'period: yearMonthOf UTC');
  ok(assertPeriodOpen([], new Date()) === yearMonthOf(new Date()), 'period: no rows = OPEN (additive behavior)');
  throws(() => assertPeriodOpen([{ yearMonth: '2026-11', status: 'CLOSED' }], new Date('2026-11-20T10:00:00Z')), 'period: CLOSED month rejected', 'PERIOD_CLOSED', PeriodError);
  ok(assertPeriodOpen([{ yearMonth: '2026-11', status: 'OPEN' }], new Date('2026-11-20T10:00:00Z')) === '2026-11', 'period: OPEN month passes');
  ok(assertYearMonth('2026-12') === '2026-12', 'period: valid YYYY-MM accepted');
  throws(() => assertYearMonth('2026-13'), 'period: bogus month rejected', 'PERIOD_BAD_MONTH', PeriodError);
  throws(() => assertYearMonth('2026/12'), 'period: malformed month rejected', 'PERIOD_BAD_MONTH', PeriodError);
}

/* ---------- source types (VOUCHER shipped for Phase C) ---------- */
ok(SOURCE_TYPES.includes('VOUCHER') && SOURCE_TYPES.includes('SETTLEMENT') && SOURCE_TYPES.includes('PAYMENT') && SOURCE_TYPES.includes('BIRD_SALE'), 'sourceTypes: voucher/settlement/payment/bird-sale recognized');

/* ---------- integration (optional, SQLite only) ---------- */
const url = process.env.DATABASE_URL || '';
if (url && url.startsWith('file:')) {
  try {
    const { execSync } = await import('node:child_process');
    const { PrismaClient } = await import('@prisma/client');
    execSync('npx prisma db push --skip-generate', { stdio: 'pipe' });
    const db = new PrismaClient({ datasources: { db: { url } } });

    const farm = await db.farm.create({ data: { name: `acct-it-${Date.now()}`, ownerName: 'Integration' } });

    // 1) Party + bill + payment, GL posting tie-out
    const party = await db.party.create({ data: { farmId: farm.id, kind: 'VENDOR', name: 'Sri Sai Feeds' } });
    const bill = await db.bill.create({ data: { farmId: farm.id, partyId: party.id, date: new Date(), lines: '[]', subtotalPaise: B(50000), taxPaise: 0n, totalPaise: B(50000) } });
    const pay = await db.payment.create({ data: { farmId: farm.id, partyId: party.id, direction: 'OUT', amountPaise: B(20000), mode: 'UPI', date: new Date(), allocations: JSON.stringify([{ billId: bill.id, amountPaise: 20000 }]) } });
    await postEntry(db, {
      farmId: farm.id, memo: 'payment to Sri Sai Feeds (UPI)', sourceType: 'PAYMENT', sourceId: pay.id,
      lines: [
        { accountCode: '2020', debitPaise: B(20000), creditPaise: 0n, memo: 'payment' },
        { accountCode: '1020', debitPaise: 0n, creditPaise: B(20000), memo: 'bank' },
      ],
    });
    const tb1 = await trialBalance(db, farm.id, {});
    const gl2020 = tb1.accounts.find((a) => a.accountCode === '2020');
    const gl1020 = tb1.accounts.find((a) => a.accountCode === '1020');
    ok(gl2020 && gl2020.debitPaise === B(20000) && gl2020.creditPaise === 0n, 'integration: vendor payable debited by payment');
    ok(gl1020 && gl1020.creditPaise === B(20000), 'integration: bank credited');
    ok(tb1.balanced, 'integration: trial balance nets zero after payment posting');

    // 2) Settlement: one per flock, compound entry, idempotent block
    const flock = await db.flock.create({ data: { farmId: farm.id, code: `IT-${Date.now()}`, breed: 'Cobb430Y', startDate: new Date(Date.now() - 20 * 86400000), chickCount: 100 } });
    for (let d = 1; d <= 20; d++) {
      await db.dailyEntry.create({ data: { flockId: flock.id, date: new Date(Date.now() - (21 - d) * 86400000), dayNumber: d, mortality: 0, feedKg: 5 } });
    }
    const farmerParty = await db.party.create({ data: { farmId: farm.id, kind: 'FARMER', name: 'Ramesh' } });
    const settleLines = buildSettlementLines({ components: [{ side: 'DEBIT', accountCode: '5050', description: 'bird share payable', amountPaise: B(100000) }] });
    const entry1 = await postEntry(db, { farmId: farm.id, memo: `Farmer settlement — ${flock.code} → Ramesh`, sourceType: 'SETTLEMENT', sourceId: flock.id, lines: settleLines });
    ok(settlementNetPaise(settleLines) === B(100000), 'integration: settlement net payable 100000');
    const dup = await db.journalEntry.findFirst({ where: { farmId: farm.id, sourceType: 'SETTLEMENT', sourceId: flock.id, status: 'POSTED' } });
    ok(dup && dup.id === entry1.id, 'integration: settlement lookup finds the one entry (re-post guard data)');

    // 3) Period lock blocks ALL posting paths (incl. back-dated)
    const ym = yearMonthOf(new Date(Date.now() - 40 * 86400000));
    await db.postingPeriod.create({ data: { farmId: farm.id, yearMonth: ym, status: 'CLOSED', closedBy: 'owner' } });
    let blocked = false;
    try {
      await postEntry(db, { farmId: farm.id, date: new Date(Date.now() - 40 * 86400000), memo: 'back-dated into closed month', sourceType: 'VOUCHER', lines: [
        { accountCode: '5050', debitPaise: B(100), creditPaise: 0n, memo: '' },
        { accountCode: '1010', debitPaise: 0n, creditPaise: B(100), memo: '' },
      ] });
    } catch (e) { blocked = e instanceof LedgerError && e.code === 'PERIOD_CLOSED'; }
    ok(blocked, 'integration: post into CLOSED period rejected with PERIOD_CLOSED');
    const curYm = yearMonthOf(new Date());
    await db.postingPeriod.create({ data: { farmId: farm.id, yearMonth: curYm, status: 'CLOSED', closedBy: 'owner' } });
    let blockedCurrent = false;
    try {
      await postEntry(db, { farmId: farm.id, memo: 'today into closed current month', sourceType: 'VOUCHER', lines: [
        { accountCode: '5050', debitPaise: B(100), creditPaise: 0n, memo: '' },
        { accountCode: '1010', debitPaise: 0n, creditPaise: B(100), memo: '' },
      ] });
    } catch (e) { blockedCurrent = e instanceof LedgerError && e.code === 'PERIOD_CLOSED'; }
    ok(blockedCurrent, 'integration: current-month posting rejected after lock');
    await db.postingPeriod.update({ where: { farmId_yearMonth: { farmId: farm.id, yearMonth: curYm } }, data: { status: 'OPEN' } });
    const after = await postEntry(db, { farmId: farm.id, memo: 'after reopen', sourceType: 'VOUCHER', lines: [
      { accountCode: '5060', debitPaise: B(100), creditPaise: 0n, memo: '' },
      { accountCode: '1010', debitPaise: 0n, creditPaise: B(100), memo: '' },
    ] });
    ok(!!after, 'integration: posting allowed again after reopen');

    // 4) Invoice flow: tax gating + exact CGST/SGST + posting
    const invoiceCount = await db.invoice.count({ where: { farmId: farm.id } });
    const invoiceNo = nextInvoiceNo('INV', yearMonthOf(new Date()), invoiceCount + 1);
    const inv = buildInvoice({ invoiceNo, party: { name: 'Walk-in Buyer' }, items: [{ description: 'Live birds', qty: 10, unitPricePaise: B(10500) }], taxRatePct: 5, hsnCode: '0105' });
    const split = splitTax({ taxPaise: inv.taxPaise, taxStream: 'CGST_SGST' });
    ok(inv.subtotalPaise === B(105000) && inv.taxPaise === B(5250) && inv.grandPaise === B(110250), 'integration: invoice math (10 birds @ ₹105 @ 5%)');
    ok(split.cgstPaise + split.sgstPaise === inv.taxPaise, 'integration: CGST+SGST == total tax');
    const saleLines = buildSalePosting({ grandPaise: inv.grandPaise, taxablePaise: inv.subtotalPaise, taxPaise: inv.taxPaise, memo: `bird sale ${invoiceNo}` });
    const saleEntry = await postEntry(db, { farmId: farm.id, memo: `Bird sale invoice ${invoiceNo} — Walk-in Buyer`, sourceType: 'BIRD_SALE', sourceId: null, lines: saleLines });
    await db.invoice.create({ data: {
      farmId: farm.id, invoiceNo, buyerName: 'Walk-in Buyer', taxStream: 'CGST_SGST', date: new Date(),
      lines: JSON.stringify(inv.lines.map((l) => ({ ...l, unitPricePaise: Number(l.unitPricePaise), lineTotalPaise: Number(l.lineTotalPaise), taxPaise: Number(l.taxPaise), grandPaise: Number(l.grandPaise) }))), taxablePaise: inv.subtotalPaise, taxPaise: inv.taxPaise,
      cgstPaise: split.cgstPaise, sgstPaise: split.sgstPaise, igstPaise: 0n, grandPaise: inv.grandPaise,
      ratePct: 5, entryId: saleEntry.id,
    } });
    await db.journalEntry.update({ where: { id: saleEntry.id }, data: { sourceId: (await db.invoice.findFirst({ where: { farmId: farm.id, invoiceNo } })).id } });
    const tb2 = await trialBalance(db, farm.id, {});
    ok(tb2.balanced, 'integration: trial balance still nets zero after invoice posting');
    const byCode = new Map(tb2.accounts.map((a) => [a.accountCode, a]));
    ok(byCode.get('4020') && byCode.get('4020').creditPaise === B(105000), 'integration: bird sales 4020 = invoice taxable only (settlement went to 5050 expense)');
    ok(byCode.get('5050') && byCode.get('5050').debitPaise === B(100000), 'integration: settlement charge sits on 5050');
    ok(byCode.get('2100') && byCode.get('2100').creditPaise === B(5250), 'integration: GST output 2100 = 5250');
    ok(byCode.get('1010') && byCode.get('1010').debitPaise > 0n, 'integration: cash debited by sale');
    const invRow = await db.invoice.findFirst({ where: { farmId: farm.id, invoiceNo } });
    ok(invRow && BigInt(invRow.cgstPaise) + BigInt(invRow.sgstPaise) === BigInt(invRow.taxPaise), 'integration: stored split sums exactly (re-read from DB)');

    // cleanup (integration DB is throwaway, but keep it tidy)
    await db.farm.delete({ where: { id: farm.id } });
    await db.$disconnect();
    console.log('ok: integration lane completed (SQLite)');
  } catch (e) {
    console.error('FAIL: integration lane errored:', e.message);
    fail++;
  }
} else {
  console.log('ok: integration lane skipped (no DATABASE_URL) — pure lanes only');
}

console.log(fail === 0 ? 'ALL PASS' : `${fail} FAILURES`);
process.exit(fail === 0 ? 0 : 1);
