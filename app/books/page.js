import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { trialBalance } from '@/lib/ledger/postEntry';
import { pnlFromTrialBalance, balanceSheetFromTrialBalance, classifyAccountCode } from '@/lib/accounting/invoice';
import { assertYearMonth, yearMonthOf } from '@/lib/accounting/period';
import { onHandByLot, lotRemainingValuePaise } from '@/lib/inventory/stock';
import { allocatedByBill, partyBalances } from '@/lib/accounting/parties';
import { VoucherForm } from '@/components/accounting-client';
import { SectionCard, Empty } from '@/components/charts';
import { inr, fmtDate } from '@/lib/format';
import { CloseControls } from '@/components/accounting-client';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const KIND_GL_CODE = { FEED: '1100', MEDICINE: '1110', VACCINE: '1120', EGG: '1130' };

export default async function BooksPage({ searchParams }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const farmId = user?.farmId || null;
  const farm = farmId ? await db.farm.findUnique({ where: { id: farmId } }) : null;

  if (farmId && !featureEnabled(farm?.plan || 'FREE', 'accountingModule')) {
    return (
      <>
        <h1 className="page-title">Books</h1>
        <div className="page-sub">Trial balance, day book, P&amp;L and the month-end close — the double-entry core on view</div>
        <div className="card"><Empty>The Accounting module is part of the <b>Pro</b> plan.<br /><br /><Link className="btn b-blue" href="/pricing">See Plans &amp; Upgrade</Link></Empty></div>
      </>
    );
  }
  if (!farmId) {
    return (
      <>
        <h1 className="page-title">Books</h1>
        <div className="page-sub">Trial balance, day book, P&amp;L and the month-end close — the double-entry core on view</div>
        <div className="card"><Empty>The books belong to a farm — your account has no farm context.</Empty></div>
      </>
    );
  }

  const sp = await searchParams || {};
  const now = new Date();
  const ym = (() => { try { return assertYearMonth(sp.ym || yearMonthOf(now)); } catch { return yearMonthOf(now); } })();
  const [yy, mm] = ym.split('-').map(Number);
  const monthStart = new Date(Date.UTC(yy, mm - 1, 1));
  const monthEnd = new Date(Date.UTC(yy, mm, 0, 23, 59, 59, 999));

  // Day-book filters (server-side; searchParams drive them).
  const from = sp.from ? new Date(sp.from) : null;
  const to = sp.to ? new Date(sp.to) : null;
  const daybookWhere = {
    farmId,
    ...(sp.sourceType ? { sourceType: String(sp.sourceType) } : {}),
    ...((from && !isNaN(from) ? { date: { ...(from ? { gte: from } : {}), ...(to && !isNaN(to) ? { lte: to } : {}) } } : (to && !isNaN(to) ? { date: { lte: to } } : {}))),
  };

  const [tbMonth, tbAll, entries, period, flocks, lots, moves, bills, payments] = await Promise.all([
    trialBalance(db, farmId, { from: monthStart, to: monthEnd }),
    trialBalance(db, farmId, {}),
    db.journalEntry.findMany({ where: daybookWhere, include: { lines: true }, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 120 }),
    db.postingPeriod.findUnique({ where: { farmId_yearMonth: { farmId, yearMonth: ym } } }),
    db.flock.findMany({ where: { farmId } }),
    db.stockLot.findMany({ where: { farmId } }),
    db.stockMove.findMany({ where: { farmId } }),
    db.bill.findMany({ where: { farmId }, include: { party: true } }),
    db.payment.findMany({ where: { farmId } }),
  ]);

  const pnlMonth = pnlFromTrialBalance(tbMonth.accounts);
  const bs = balanceSheetFromTrialBalance(tbAll.accounts, tbAll.accounts);

  // Month-end checklist evidence (same computations as the API — one ritual).
  const onHand = onHandByLot(lots, moves);
  const stockValueByKind = { FEED: 0n, MEDICINE: 0n, VACCINE: 0n, EGG: 0n };
  for (const lot of lots) {
    if (Number(onHand.get(lot.id) ?? 0n) > 0n) stockValueByKind[lot.kind] += lotRemainingValuePaise(lot.lotCostPaise, moves.filter((m) => m.lotId === lot.id));
  }
  const glByCode = new Map(tbAll.accounts.map((a) => [a.accountCode, a]));
  const invRows = Object.entries(KIND_GL_CODE).map(([kind, code]) => {
    const a = glByCode.get(code);
    const gl = a ? a.debitPaise - a.creditPaise : 0n;
    return { kind, code, sub: stockValueByKind[kind], gl, ok: (stockValueByKind[kind] - gl) === 0n };
  });
  const balances = partyBalances({ parties: bills.map((b) => b.party), bills, payments });
  const subByKind = { FARMER: 0n, VENDOR: 0n };
  for (const p of balances) if (subByKind[p.kind] !== undefined) subByKind[p.kind] += p.payablePaise;
  const partyRows = [['FARMER', '2010'], ['VENDOR', '2020']].map(([kind, code]) => {
    const a = glByCode.get(code);
    const gl = a ? a.creditPaise - a.debitPaise : 0n;
    return { kind, code, sub: subByKind[kind], gl, ok: (subByKind[kind] - gl) === 0n };
  });
  const orphanCount = await db.journalEntry.count({ where: { farmId, status: 'POSTED', sourceType: { notIn: ['MANUAL', 'VOUCHER'] }, sourceId: null } });
  const periodStatus = period?.status || 'OPEN';

  const STATUS_CHIP = (ok) => <span className={`chip ${ok ? 'green' : 'amber'}`}>{ok ? 'PASS' : 'NEEDS EYES'}</span>;

  return (
    <>
      <div className="flex-between">
        <div>
          <h1 className="page-title">Books</h1>
          <div className="page-sub">The double-entry core on view — trial balance, day book, statements and the month-end close</div>
        </div>
        <div className="row">
          <span className={`chip ${periodStatus === 'OPEN' ? 'green' : 'red'}`} style={{ fontSize: 12 }}>{ym} · {periodStatus}</span>
          <CloseControls ym={ym} periodStatus={periodStatus} />
        </div>
      </div>

      <div className="stats">
        <div className="stat good"><div className="v">{tbMonth.balanced ? 'YES' : 'NO'}</div><div className="l">Trial balance nets zero ({ym})</div></div>
        <div className="stat"><div className="v">{inr(Number(pnlMonth.netProfitPaise) / 100)}</div><div className="l">Net profit ({ym})</div></div>
        <div className="stat"><div className="v">{inr(Number(bs.totalAssetsPaise) / 100)}</div><div className="l">Assets</div></div>
        <div className="stat good"><div className="v">{bs.balanced ? 'BALANCED' : 'OFF'}</div><div className="l">A = L + E + result</div></div>
      </div>

      <div className="grid2">
        <SectionCard title={`Trial balance — ${ym}`} right={<span className="muted">POSTED entries only; reversals drop out</span>}>
          {tbMonth.accounts.length ? (
            <div className="tblwrap">
              <table className="tbl">
                <thead><tr><th>Code</th><th>Account</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
                <tbody>
                  {tbMonth.accounts.map((a) => (
                    <tr key={a.accountCode}>
                      <td><b>{a.accountCode}</b></td>
                      <td>{classifyAccountCode(a.accountCode)}</td>
                      <td className="num">{Number(a.debitPaise) ? inr(Number(a.debitPaise) / 100) : '—'}</td>
                      <td className="num">{Number(a.creditPaise) ? inr(Number(a.creditPaise) / 100) : '—'}</td>
                      <td className="num">{inr(Number(a.balancePaise) / 100)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No postings this month yet — everything lands here from Inventory, Parties, Invoices and vouchers.</Empty>}
        </SectionCard>

        <SectionCard title={`P&L — ${ym}`} right={<span className="muted">income − expense · SQL aggregates</span>}>
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Account</th><th>Income</th><th>Expense</th></tr></thead>
              <tbody>
                {[...pnlMonth.income.map((r) => ({ code: r.accountCode, income: r.incomePaise, expense: 0n })), ...pnlMonth.expense.map((r) => ({ code: r.accountCode, income: 0n, expense: r.expensePaise }))]
                  .sort((a, b) => a.code.localeCompare(b.code))
                  .map((r) => (
                    <tr key={r.code}><td><b>{r.code}</b></td><td className="num" style={{ color: '#188038' }}>{Number(r.income) ? inr(Number(r.income) / 100) : '—'}</td><td className="num" style={{ color: Number(r.expense) ? '#d93025' : undefined }}>{Number(r.expense) ? inr(Number(r.expense) / 100) : '—'}</td></tr>
                  ))}
                <tr style={{ borderTop: '2px solid var(--border)' }}>
                  <td><b>Net</b></td>
                  <td className="num" colSpan="2"><b>{inr(Number(pnlMonth.netProfitPaise) / 100)} {pnlMonth.netProfitPaise >= 0n ? 'profit' : 'loss'}</b></td>
                </tr>
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Balance sheet" right={<span className="muted">as of now · all POSTED history</span>}>
        <div className="grid2">
          <div>
            <h3 style={{ fontSize: 13 }}>Assets</h3>
            <table className="tbl">
              <tbody>
                {bs.assets.length ? bs.assets.map((r) => <tr key={r.accountCode}><td>{r.accountCode}</td><td className="num">{inr(Number(r.balancePaise) / 100)}</td></tr>) : <tr><td className="muted">—</td><td></td></tr>}
              </tbody>
            </table>
          </div>
          <div>
            <h3 style={{ fontSize: 13 }}>Liabilities &amp; Equity</h3>
            <table className="tbl">
              <tbody>
                {bs.liabilities.map((r) => <tr key={r.accountCode}><td>{r.accountCode}</td><td className="num">{inr(Number(r.balancePaise) / 100)}</td></tr>)}
                {bs.equity.map((r) => <tr key={r.accountCode}><td>{r.accountCode}</td><td className="num">{inr(Number(r.balancePaise) / 100)}</td></tr>)}
                <tr><td>Retained result (all-time P&amp;L)</td><td className="num">{inr(Number(bs.retainedResultPaise) / 100)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <p className="muted mt8" style={{ fontSize: 12 }}>Assets {inr(Number(bs.totalAssetsPaise) / 100)} = Liabilities {inr(Number(bs.totalLiabilitiesPaise) / 100)} + Equity {inr(Number(bs.totalEquityPaise) / 100)} + Result {inr(Number(bs.retainedResultPaise) / 100)} — {bs.balanced ? 'the equation holds.' : 'IT DOES NOT HOLD — find the unbalanced posting before anything else.'}</p>
      </SectionCard>

      <SectionCard title="Day book" right={<span className="muted">every entry links its source · reversals marked</span>}>
        <form method="get" className="row mt8" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="field"><label>From</label><input type="date" name="from" defaultValue={sp.from || ''} /></div>
          <div className="field"><label>To</label><input type="date" name="to" defaultValue={sp.to || ''} /></div>
          <div className="field">
            <label>Source</label>
            <select name="sourceType" defaultValue={sp.sourceType || ''}>
              <option value="">All sources</option>
              {['MANUAL', 'VOUCHER', 'STOCK_MOVE', 'SETTLEMENT', 'PAYMENT', 'BIRD_SALE', 'EGG_SALE', 'DAILY_ENTRY', 'BILL'].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <input type="hidden" name="ym" value={ym} />
          <button className="btn b-grey sm">Filter</button>
        </form>
        {entries.length ? (
          <div className="tblwrap mt8">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Memo</th><th>Source</th><th>Legs</th><th>Amount</th><th>By</th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id} style={e.status === 'REVERSED' ? { opacity: 0.6 } : null}>
                    <td>{fmtDate(e.date)}</td>
                    <td>{e.memo} {e.status === 'REVERSED' && <span className="chip red">REVERSED → #{e.reversedById}</span>}</td>
                    <td className="muted">{e.sourceType}{e.sourceId ? ` #${e.sourceId}` : ''}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{e.lines.map((l) => `${l.accountCode} ${Number(l.debitPaise) ? 'DR' : 'CR'} ${inr(Number(l.debitPaise || l.creditPaise) / 100)}`).join(' · ')}</td>
                    <td className="num"><b>{inr(Number(e.lines.reduce((a, l) => a + (l.debitPaise > BigInt(0) ? l.debitPaise : l.creditPaise), BigInt(0))) / 100)}</b></td>
                    <td className="muted">{e.actor || 'system'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No entries for this filter.</Empty>}
      </SectionCard>

      <div className="grid2">
        <SectionCard title="Post a voucher (manual journal entry)">
          <VoucherForm />
        </SectionCard>

        <SectionCard title={`Month-end close — ${ym}`} right={<span className="muted">one ritual, six steps, visible evidence</span>}>
          <div style={{ display: 'grid', gap: 10 }}>
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>1 · Completeness — every flock day has a daily entry; vaccines done</span>
              <span className="chip blue">see Flocks page</span>
            </div>
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>2 · Inventory value = GL 1100–1130</span>
              {STATUS_CHIP(invRows.every((r) => r.ok))}
            </div>
            {invRows.map((r) => (
              <div key={r.kind} className="muted" style={{ fontSize: 11.5, paddingLeft: 14 }}>
                {r.code} {r.kind}: subledger {inr(Number(r.sub) / 100)} vs GL {inr(Number(r.gl) / 100)} {r.ok ? '✓' : `— diff ${inr(Number(r.sub - r.gl) / 100)}`}
              </div>
            ))}
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>3 · Party balances = GL 2010/2020</span>
              {STATUS_CHIP(partyRows.every((r) => r.ok))}
            </div>
            {partyRows.map((r) => (
              <div key={r.kind} className="muted" style={{ fontSize: 11.5, paddingLeft: 14 }}>
                {r.code} {r.kind}: subledger {inr(Number(r.sub) / 100)} vs GL {inr(Number(r.gl) / 100)} {r.ok ? '✓' : `— diff ${inr(Number(r.sub - r.gl) / 100)}`}
              </div>
            ))}
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>4 · Trial balance nets zero · no orphan sources</span>
              {STATUS_CHIP(tbMonth.balanced && orphanCount === 0)}
            </div>
            {orphanCount > 0 && <div className="muted" style={{ fontSize: 11.5, paddingLeft: 14 }}>{orphanCount} posted entry without a sourceId — that is a bug to fix, not an exception.</div>}
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>5 · Statements generated (P&amp;L + balance sheet above)</span>
              {STATUS_CHIP(true)}
            </div>
            <div className="flex-between" style={{ gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>6 · Lock the period</span>
              <span className={`chip ${periodStatus === 'OPEN' ? 'amber' : 'green'}`}>{periodStatus}</span>
            </div>
            <p className="muted mt8" style={{ fontSize: 11.5 }}>After lock, nothing posts into {ym} from any module — reopen is the only way back, and the audit log records who did it.</p>
          </div>
        </SectionCard>
      </div>
    </>
  );
}
