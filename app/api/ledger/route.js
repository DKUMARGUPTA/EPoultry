import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { trialBalance } from '@/lib/ledger/postEntry';
import { assertYearMonth, assertPeriodOpen } from '@/lib/accounting/period';

export const dynamic = 'force-dynamic';

/**
 * GET /api/ledger?view=trial-balance|daybook
 *   trial-balance: ?from&to (ISO dates) — GROUP BY account, asserts net zero.
 *   daybook: ?from&to&accountCode&sourceType — chronological posted entries with
 *   their lines; every row carries its source (skills/accounting: day-book rows
 *   link their source; reversed entries appear marked, audit view stays intact).
 */
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ view: 'trial-balance', accounts: [], totalDebitPaise: 0, totalCreditPaise: 0, balanced: true });

  const url = new URL(req.url);
  const view = url.searchParams.get('view') || 'trial-balance';
  const parseDate = (s, endOfDay = false) => {
    if (!s) return undefined;
    const d = new Date(s);
    if (isNaN(d.getTime())) return undefined;
    if (endOfDay) d.setHours(23, 59, 59, 999);
    return d;
  };
  const from = parseDate(url.searchParams.get('from'));
  const to = parseDate(url.searchParams.get('to'), true);
  const range = { ...(from ? { from } : {}), ...(to ? { to } : {}) };

  if (view === 'trial-balance') {
    const tb = await trialBalance(db, user.farmId, range);
    return Response.json({
      view,
      accounts: tb.accounts.map((a) => ({ accountCode: a.accountCode, debitPaise: Number(a.debitPaise), creditPaise: Number(a.creditPaise), balancePaise: Number(a.balancePaise) })),
      totalDebitPaise: Number(tb.totalDebitPaise),
      totalCreditPaise: Number(tb.totalCreditPaise),
      balanced: tb.balanced,
    });
  }

  // daybook
  const where = {
    farmId: user.farmId,
    ...(url.searchParams.get('sourceType') ? { sourceType: url.searchParams.get('sourceType') } : {}),
    ...(Object.keys(range).length ? { date: range } : {}),
  };
  const entries = await db.journalEntry.findMany({
    where,
    include: { lines: url.searchParams.get('accountCode') ? { where: { accountCode: url.searchParams.get('accountCode') } } : true },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: 200,
  });
  return Response.json({
    view: 'daybook',
    entries: entries.map((e) => ({
      id: e.id, date: e.date, memo: e.memo, sourceType: e.sourceType, sourceId: e.sourceId,
      status: e.status, reversedById: e.reversedById, actor: e.actor,
      lines: e.lines.map((l) => ({ accountCode: l.accountCode, debitPaise: Number(l.debitPaise), creditPaise: Number(l.creditPaise), memo: l.memo })),
      totalPaise: Number(e.lines.reduce((a, l) => a + (l.debitPaise > BigInt(0) ? l.debitPaise : l.creditPaise), BigInt(0))),
    })),
  });
}
