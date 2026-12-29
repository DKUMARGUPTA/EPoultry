import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { allocatedByBill, ageingBuckets, partyBalances } from '@/lib/accounting/parties';
import { PartyForm, BillForm, PaymentForm } from '@/components/accounting-client';
import { SectionCard, Empty } from '@/components/charts';
import { inr, fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function PartiesPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const farmId = user?.farmId || null;
  const farm = farmId ? await db.farm.findUnique({ where: { id: farmId } }) : null;

  if (farmId && !featureEnabled(farm?.plan || 'FREE', 'accountingModule')) {
    return (
      <>
        <h1 className="page-title">Parties</h1>
        <div className="page-sub">Vendors, farmers, bills and payments — who owes what to whom</div>
        <div className="card"><Empty>The Accounting module is part of the <b>Pro</b> plan.<br /><br /><Link className="btn b-blue" href="/pricing">See Plans &amp; Upgrade</Link></Empty></div>
      </>
    );
  }
  if (!farmId) {
    return (
      <>
        <h1 className="page-title">Parties</h1>
        <div className="page-sub">Vendors, farmers, bills and payments — who owes what to whom</div>
        <div className="card"><Empty>Party accounts belong to a farm — your account has no farm context.</Empty></div>
      </>
    );
  }

  const [parties, bills, payments] = await Promise.all([
    db.party.findMany({ where: { farmId }, orderBy: { name: 'asc' } }),
    db.bill.findMany({ where: { farmId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }),
    db.payment.findMany({ where: { farmId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }),
  ]);

  const allocated = allocatedByBill(payments);
  const balances = partyBalances({ parties, bills, payments });
  const billsByParty = new Map();
  for (const b of bills) {
    if (!billsByParty.has(b.partyId)) billsByParty.set(b.partyId, []);
    billsByParty.get(b.partyId).push({ ...b, outstandingPaise: BigInt(b.totalPaise) - (allocated.get(b.id) || 0n) });
  }
  const totalPayable = balances.reduce((a, p) => a + (p.payablePaise > 0n ? p.payablePaise : 0n), 0n);
  const totalReceivable = balances.reduce((a, p) => a + (p.payablePaise < 0n ? -p.payablePaise : 0n), 0n);
  const partyOptions = parties.map((p) => ({ id: p.id, name: p.name, kind: p.kind }));

  return (
    <>
      <div className="flex-between">
        <div>
          <h1 className="page-title">Parties</h1>
          <div className="page-sub">Vendors, farmers, bills and payments — balances always derived, never stored</div>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{inr(Number(totalPayable) / 100)}</div><div className="l">We owe (payable)</div></div>
        <div className="stat"><div className="v">{inr(Number(totalReceivable) / 100)}</div><div className="l">Owed to us (advances/recoveries)</div></div>
        <div className="stat"><div className="v">{bills.filter((b) => BigInt(b.totalPaise) - (allocated.get(b.id) || 0n) > 0n).length}</div><div className="l">Open bills</div></div>
        <div className="stat"><div className="v">{parties.length}</div><div className="l">Parties</div></div>
      </div>

      <SectionCard title="Party balances &amp; ageing" right={<span className="muted">ageing from bill date · 0–30 / 31–60 / 61–90 / 90+</span>}>
        {balances.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Party</th><th>Kind</th><th>Balance</th><th>Open bills</th><th>0–30</th><th>31–60</th><th>61–90</th><th>90+</th><th></th></tr></thead>
              <tbody>
                {balances.map((p) => {
                  const age = ageingBuckets({ bills: billsByParty.get(p.id) || [] });
                  const neg = p.payablePaise < 0n;
                  return (
                    <tr key={p.id}>
                      <td><b>{p.name}</b></td>
                      <td>{p.kind}</td>
                      <td className="num" style={{ fontWeight: 700, color: neg ? '#1a73e8' : Number(p.payablePaise) === 0 ? '#5f6368' : '#d93025' }}>
                        {inr(Number(p.payablePaise) / 100)}{neg ? ' (they owe)' : ''}
                      </td>
                      <td className="num">{(billsByParty.get(p.id) || []).filter((b) => b.outstandingPaise > 0n).length}</td>
                      <td className="num">{Number(age.d0_30) ? inr(Number(age.d0_30) / 100) : '—'}</td>
                      <td className="num">{Number(age.d31_60) ? inr(Number(age.d31_60) / 100) : '—'}</td>
                      <td className="num">{Number(age.d61_90) ? inr(Number(age.d61_90) / 100) : '—'}</td>
                      <td className="num" style={{ color: Number(age.d90p) ? '#d93025' : undefined }}>{Number(age.d90p) ? inr(Number(age.d90p) / 100) : '—'}</td>
                      <td><Link className="link" href={`/parties/${p.id}`}>Statement →</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No parties yet — add your feed supplier or medicine vendor below.</Empty>}
      </SectionCard>

      <div className="grid2">
        <SectionCard title="Add a party">
          <PartyForm />
        </SectionCard>
        <SectionCard title="Record a bill (vendor invoice received)">
          {parties.length ? <BillForm parties={partyOptions} /> : <Empty>Add a party first — bills attach to parties.</Empty>}
        </SectionCard>
      </div>

      <SectionCard title="Record a payment" right={<span className="muted">allocations must settle specific bills — no silent advances</span>}>
        {parties.length ? <PaymentForm parties={partyOptions} /> : <Empty>Add a party first.</Empty>}
      </SectionCard>

      <SectionCard title="Bills" right={<span className="muted">{bills.length} bills</span>}>
        {bills.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Bill</th><th>Party</th><th>Date</th><th>Due</th><th>Total</th><th>Outstanding</th><th>Status</th></tr></thead>
              <tbody>
                {bills.slice(0, 30).map((b) => {
                  const alloc = allocated.get(b.id) || 0n;
                  const outstanding = BigInt(b.totalPaise) - alloc;
                  const status = outstanding <= 0n ? 'PAID' : alloc > 0n ? 'PARTIAL' : 'OPEN';
                  const overdue = outstanding > 0n && b.dueDate && new Date(b.dueDate).getTime() < Date.now();
                  const chip = status === 'PAID' ? 'green' : status === 'PARTIAL' ? 'amber' : overdue ? 'red' : 'blue';
                  return (
                    <tr key={b.id}>
                      <td><b>{b.billNo || `#${b.id}`}</b></td>
                      <td>{parties.find((p) => p.id === b.partyId)?.name || '—'}</td>
                      <td>{fmtDate(b.date)}</td>
                      <td style={overdue ? { color: '#d93025', fontWeight: 700 } : null}>{b.dueDate ? fmtDate(b.dueDate) : '—'}</td>
                      <td className="num">{inr(Number(b.totalPaise) / 100)}</td>
                      <td className="num">{inr(Number(outstanding) / 100)}</td>
                      <td><span className={`chip ${chip}`}>{status}{overdue ? ' · overdue' : ''}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No bills recorded yet.</Empty>}
      </SectionCard>

      <SectionCard title="Payments" right={<span className="muted">{payments.length} payments</span>}>
        {payments.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Party</th><th>Direction</th><th>Amount</th><th>Mode</th><th>Ref</th><th>Bills settled</th><th>By</th></tr></thead>
              <tbody>
                {payments.slice(0, 20).map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.date)}</td>
                    <td>{parties.find((x) => x.id === p.partyId)?.name || '—'}</td>
                    <td>{p.direction}</td>
                    <td className="num"><b>{inr(Number(p.amountPaise) / 100)}</b></td>
                    <td>{p.mode}</td>
                    <td className="muted">{p.refNo || '—'}</td>
                    <td className="muted">{JSON.parse(p.allocations || '[]').map((a) => `#${a.billId}`).join(', ') || '—'}</td>
                    <td className="muted">{p.actor || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No payments yet.</Empty>}
      </SectionCard>
    </>
  );
}
