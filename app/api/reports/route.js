import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { trialBalance } from '@/lib/ledger/postEntry';
import { pnlFromTrialBalance, balanceSheetFromTrialBalance } from '@/lib/accounting/invoice';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reports?type=pnl|balance-sheet&from&to
 * All aggregates are SQL GROUP BYs over POSTED lines (skills/ledger: never a
 * load-all-and-reduce). P&L covers [from, to]; the balance sheet is as-of `to`
 * with the all-time retained result closing the equation visibly.
 */
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'No farm context' }, { status: 400 });

  const url = new URL(req.url);
  const type = url.searchParams.get('type') || 'pnl';
  const parseDate = (s, endOfDay = false) => {
    if (!s) return undefined;
    const d = new Date(s);
    if (isNaN(d.getTime())) return undefined;
    if (endOfDay) d.setHours(23, 59, 59, 999);
    return d;
  };

  if (type === 'balance-sheet') {
    const asOf = parseDate(url.searchParams.get('to'), true) || new Date();
    const [tbAsOf, tbAll] = await Promise.all([
      trialBalance(db, user.farmId, { to: asOf }),
      trialBalance(db, user.farmId, {}),
    ]);
    const bs = balanceSheetFromTrialBalance(tbAsOf.accounts, tbAll.accounts);
    return Response.json({
      type,
      asOf,
      assets: bs.assets.map((r) => ({ accountCode: r.accountCode, balancePaise: Number(r.balancePaise) })),
      liabilities: bs.liabilities.map((r) => ({ accountCode: r.accountCode, balancePaise: Number(r.balancePaise) })),
      equity: bs.equity.map((r) => ({ accountCode: r.accountCode, balancePaise: Number(r.balancePaise) })),
      totalAssetsPaise: Number(bs.totalAssetsPaise),
      totalLiabilitiesPaise: Number(bs.totalLiabilitiesPaise),
      totalEquityPaise: Number(bs.totalEquityPaise),
      retainedResultPaise: Number(bs.retainedResultPaise),
      balanced: bs.balanced,
    });
  }

  // P&L
  const from = parseDate(url.searchParams.get('from'));
  const to = parseDate(url.searchParams.get('to'), true);
  const tb = await trialBalance(db, user.farmId, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
  const pnl = pnlFromTrialBalance(tb.accounts);
  return Response.json({
    type: 'pnl',
    from: from || null,
    to: to || null,
    income: pnl.income.map((r) => ({ accountCode: r.accountCode, incomePaise: Number(r.incomePaise) })),
    expense: pnl.expense.map((r) => ({ accountCode: r.accountCode, expensePaise: Number(r.expensePaise) })),
    totalIncomePaise: Number(pnl.totalIncomePaise),
    totalExpensePaise: Number(pnl.totalExpensePaise),
    netProfitPaise: Number(pnl.netProfitPaise),
    balanced: tb.balanced,
  });
}
