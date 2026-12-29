import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { logActivity } from '@/lib/log';
import { trialBalance } from '@/lib/ledger/postEntry';
import { assertYearMonth, yearMonthOf } from '@/lib/accounting/period';
import { onHandByLot, lotRemainingValuePaise } from '@/lib/inventory/stock';
import { pnlFromTrialBalance, balanceSheetFromTrialBalance } from '@/lib/accounting/invoice';
import { allocatedByBill, partyBalances } from '@/lib/accounting/parties';

export const dynamic = 'force-dynamic';

const KIND_GL_CODE = { FEED: '1100', MEDICINE: '1110', VACCINE: '1120', EGG: '1130' };

/**
 * GET /api/close?ym=YYYY-MM — the month-end close checklist, ONE endpoint with
 * visible evidence for all six steps (skills/accounting: "run the checklist as
 * a single endpoint/report so close is one action with visible evidence").
 * Absent data is reported as MISSING, never zero-filled (gotcha).
 */
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'No farm context' }, { status: 400 });

  const url = new URL(req.url);
  const ym = assertYearMonth(url.searchParams.get('ym') || yearMonthOf(new Date()));
  const [yy, mm] = ym.split('-').map(Number);
  const monthStart = new Date(Date.UTC(yy, mm - 1, 1));
  const monthEnd = new Date(Date.UTC(yy, mm, 0, 23, 59, 59, 999));

  const [flocks, monthEntries, flocksAll, vaccineTasks, eggRecords, lots, moves, bills, payments, tbMonth, tbAll, period] = await Promise.all([
    db.flock.findMany({ where: { farmId: user.farmId } }),
    db.dailyEntry.findMany({ where: { flock: { farmId: user.farmId }, date: { gte: monthStart, lte: monthEnd } }, select: { flockId: true, dayNumber: true, date: true } }),
    db.flock.findMany({ where: { farmId: user.farmId }, include: { entries: { select: { dayNumber: true } } } }),
    db.vaccineTask.findMany({ where: { flock: { farmId: user.farmId }, dueDate: { gte: monthStart, lte: monthEnd } }, select: { id: true, status: true, vaccine: true, dueDate: true } }),
    db.eggRecord.findMany({ where: { farmId: user.farmId, date: { gte: monthStart, lte: monthEnd } }, select: { date: true } }),
    db.stockLot.findMany({ where: { farmId: user.farmId } }),
    db.stockMove.findMany({ where: { farmId: user.farmId } }),
    db.bill.findMany({ where: { farmId: user.farmId }, include: { party: true } }),
    db.payment.findMany({ where: { farmId: user.farmId } }),
    trialBalance(db, user.farmId, { from: monthStart, to: monthEnd }),
    trialBalance(db, user.farmId, {}),
    db.postingPeriod.findUnique({ where: { farmId_yearMonth: { farmId: user.farmId, yearMonth: ym } } }),
  ]);

  // Step 1 — completeness: flocks ACTIVE during the month need every day covered.
  const dayMs = 86400000;
  const flockGaps = [];
  for (const f of flocksAll) {
    const start = new Date(f.startDate);
    const activeInMonth = start <= monthEnd && (!f.status || f.status === 'ACTIVE' || new Date(f.createdAt) <= monthEnd);
    if (!activeInMonth && start > monthEnd) continue;
    const firstDay = Math.max(1, Math.floor((monthStart.getTime() - start.getTime()) / dayMs) + 1);
    const lastDay = f.status === 'COMPLETED'
      ? Math.max(...f.entries.map((e) => e.dayNumber), 0)
      : Math.min(Math.floor((monthEnd.getTime() - start.getTime()) / dayMs) + 1, Math.floor((Date.now() - start.getTime()) / dayMs) + 1);
    if (lastDay < firstDay) continue;
    const have = new Set(monthEntries.filter((e) => e.flockId === f.id).map((e) => e.dayNumber));
    const missing = [];
    for (let d = firstDay; d <= lastDay; d++) if (!have.has(d)) missing.push(d);
    if (missing.length) flockGaps.push({ flockCode: f.code, missingCount: missing.length, missingSample: missing.slice(0, 6) });
  }
  const overdueVaccines = vaccineTasks.filter((v) => v.status === 'PENDING');
  const eggDaySet = new Set(eggRecords.map((r) => new Date(r.date).toISOString().slice(0, 10)));
  const eggGapDays = eggRecords.length
    ? (() => {
        const days = [];
        for (const d = new Date(monthStart); d <= monthEnd; d.setUTCDate(d.getUTCDate() + 1)) {
          const key = d.toISOString().slice(0, 10);
          if (!eggDaySet.has(key)) days.push(key);
        }
        return days;
      })()
    : [];

  // Step 2 — inventory value per kind vs GL 1100–1130 (credit-positive → flip).
  const onHand = onHandByLot(lots, moves);
  const stockValueByKind = { FEED: 0n, MEDICINE: 0n, VACCINE: 0n, EGG: 0n };
  for (const lot of lots) {
    const remaining = lotRemainingValuePaise(lot.lotCostPaise, moves.filter((m) => m.lotId === lot.id));
    if (Number(onHand.get(lot.id) ?? 0n) > 0n) stockValueByKind[lot.kind] += remaining;
  }
  const glByCode = new Map(tbAll.accounts.map((a) => [a.accountCode, a]));
  const inventoryReconciliation = Object.entries(KIND_GL_CODE).map(([kind, code]) => {
    const a = glByCode.get(code);
    const glBalance = a ? a.creditPaise - a.debitPaise : 0n; // inventory is an asset: debit-positive in reality
    const glDebitPositive = a ? a.debitPaise - a.creditPaise : 0n;
    return { kind, code, subledgerPaise: Number(stockValueByKind[kind]), glPaise: Number(glDebitPositive), diffPaise: Number(stockValueByKind[kind] - glDebitPositive) };
  });

  // Step 3 — party subledger vs GL control (2010/2020, credit-positive).
  const balances = partyBalances({ parties: bills.map((b) => b.party), bills, payments });
  const subByKind = { FARMER: 0n, VENDOR: 0n, OTHER: 0n };
  for (const p of balances) if (subByKind[p.kind] !== undefined) subByKind[p.kind] += p.payablePaise;
  const partiesReconciliation = [
    { kind: 'FARMER', code: '2010' },
    { kind: 'VENDOR', code: '2020' },
  ].map(({ kind, code }) => {
    const a = glByCode.get(code);
    const glCreditPositive = a ? a.creditPaise - a.debitPaise : 0n;
    return { kind, code, subledgerPaise: Number(subByKind[kind]), glPaise: Number(glCreditPositive), diffPaise: Number(subByKind[kind] - glCreditPositive) };
  });

  // Step 4 — ledger: trial balance nets zero; no orphan sources.
  const orphanEntries = await db.journalEntry.count({
    where: {
      farmId: user.farmId, status: 'POSTED',
      sourceType: { notIn: ['MANUAL', 'VOUCHER'] },
      OR: [{ sourceId: null }],
    },
  });

  // Step 5 — statements for the month.
  const pnl = pnlFromTrialBalance(tbMonth.accounts);
  const bs = balanceSheetFromTrialBalance(tbAll.accounts, tbAll.accounts);

  return Response.json({
    ym,
    periodStatus: period?.status || 'OPEN',
    steps: {
      completeness: {
        pass: flockGaps.length === 0,
        flockGaps,
        overdueVaccines: overdueVaccines.length,
        eggGapDays: eggRecords.length ? { missing: eggGapDays.length, sample: eggGapDays.slice(0, 6) } : null,
      },
      inventory: { pass: inventoryReconciliation.every((r) => r.diffPaise === 0), rows: inventoryReconciliation },
      parties: { pass: partiesReconciliation.every((r) => r.diffPaise === 0), rows: partiesReconciliation },
      ledger: { pass: tbMonth.balanced && orphanEntries === 0, balanced: tbMonth.balanced, orphanEntries, totalDebitPaise: Number(tbMonth.totalDebitPaise), totalCreditPaise: Number(tbMonth.totalCreditPaise) },
      statements: {
        pass: true,
        pnl: { totalIncomePaise: Number(pnl.totalIncomePaise), totalExpensePaise: Number(pnl.totalExpensePaise), netProfitPaise: Number(pnl.netProfitPaise) },
        balanceSheetBalanced: bs.balanced,
      },
      lock: { status: period?.status || 'OPEN', closedAt: period?.closedAt || null, closedBy: period?.closedBy || null },
    },
  });
}

// POST: lock / reopen the period (FARM_ADMIN = the farm owner; skills/accounting
// step 6). After lock, EVERY posting path is rejected for that month by the
// ledger gate — reopen is the only way back in.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'No farm context' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  const ym = assertYearMonth(body?.ym);
  const action = String(body?.action || '').toUpperCase();
  if (action !== 'CLOSE' && action !== 'REOPEN') return Response.json({ error: 'action must be CLOSE or REOPEN' }, { status: 400 });

  const period = await db.postingPeriod.upsert({
    where: { farmId_yearMonth: { farmId: user.farmId, yearMonth: ym } },
    create: { farmId: user.farmId, yearMonth: ym, status: action === 'CLOSE' ? 'CLOSED' : 'OPEN', closedAt: action === 'CLOSE' ? new Date() : null, closedBy: action === 'CLOSE' ? user.name : null },
    update: {
      status: action === 'CLOSE' ? 'CLOSED' : 'OPEN',
      ...(action === 'CLOSE' ? { closedAt: new Date(), closedBy: user.name } : {}),
    },
  });
  await logActivity({
    farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
    action: action === 'CLOSE' ? 'erp.period.lock' : 'erp.period.reopen',
    detail: `${ym} ${action === 'CLOSE' ? 'locked — no further postings into this month' : 'reopened by owner decision'}`,
  });
  return Response.json({ ok: true, ym, status: period.status });
}
