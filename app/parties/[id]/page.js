import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { allocatedByBill, ageingBuckets } from '@/lib/accounting/parties';
import { inr, fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function PartyStatementPage({ params }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { id } = await params;
  const partyId = Number(id);
  if (!user.farmId || !Number.isInteger(partyId)) {
    return <div className="card"><p>Party not found.</p><Link className="link" href="/parties">← Back to parties</Link></div>;
  }
  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party || party.farmId !== user.farmId) {
    return <div className="card"><p>Party not found.</p><Link className="link" href="/parties">← Back to parties</Link></div>;
  }

  const [bills, payments] = await Promise.all([
    db.bill.findMany({ where: { partyId }, orderBy: [{ date: 'asc' }, { id: 'asc' }] }),
    db.payment.findMany({ where: { partyId }, orderBy: [{ date: 'asc' }, { id: 'asc' }] }),
  ]);
  const allocated = allocatedByBill(payments);
  const billRows = bills.map((b) => ({ ...b, allocatedPaise: allocated.get(b.id) || 0n, outstandingPaise: BigInt(b.totalPaise) - (allocated.get(b.id) || 0n) }));
  const age = ageingBuckets({ bills: billRows });
  const payable = BigInt(party.openingBalancePaise) + billRows.reduce((a, b) => a + BigInt(b.totalPaise), 0n)
    + payments.filter((p) => p.direction === 'IN').reduce((a, p) => a + p.amountPaise, 0n)
    - payments.filter((p) => p.direction === 'OUT').reduce((a, p) => a + p.amountPaise, 0n);

  // Chronological statement lines (bills + payments interleaved by date).
  const lines = [
    ...billRows.map((b) => ({ date: b.date, kind: 'BILL', label: `Bill ${b.billNo || `#${b.id}`}`, debit: 0n, credit: BigInt(b.totalPaise), ref: `bill:${b.id}` })),
    ...payments.map((p) => ({ date: p.date, kind: p.direction === 'OUT' ? 'PAID OUT' : 'RECEIVED', label: `${p.mode}${p.refNo ? ` · ${p.refNo}` : ''}`, debit: p.direction === 'OUT' ? p.amountPaise : 0n, credit: p.direction === 'IN' ? p.amountPaise : 0n, ref: `payment:${p.id}` })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date) || a.kind.localeCompare(b.kind));

  let running = BigInt(party.openingBalancePaise);

  return (
    <>
      <div className="flex-between">
        <div>
          <h1 className="page-title">{party.name}</h1>
          <div className="page-sub">{party.kind}{party.phone ? ` · ${party.phone}` : ''}{party.gstin ? ` · GSTIN ${party.gstin}` : ''} — running account statement</div>
        </div>
        <Link className="btn b-grey sm" href="/parties">← Parties</Link>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{inr(Number(payable) / 100)}</div><div className="l">Balance {payable < 0n ? '(they owe us)' : '(we owe)'}</div></div>
        <div className="stat"><div className="v">{inr(Number(age.totalPaise) / 100)}</div><div className="l">Outstanding</div></div>
        <div className="stat"><div className="v">{inr(Number(billRows.reduce((a, b) => a + BigInt(b.totalPaise), 0n)) / 100)}</div><div className="l">Bills total</div></div>
        <div className="stat"><div className="v">{inr(Number(payments.reduce((a, p) => a + p.amountPaise, 0n)) / 100)}</div><div className="l">Payments total</div></div>
      </div>

      <div className="card">
        <h3>Ageing (from bill date)</h3>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          {[['0–30', age.d0_30], ['31–60', age.d31_60], ['61–90', age.d61_90], ['90+', age.d90p]].map(([label, v]) => (
            <div key={label} style={{ background: '#f8f9fa', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 14px', minWidth: 110 }}>
              <div style={{ fontSize: 11, color: '#5f6368' }}>{label} days</div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{inr(Number(v) / 100)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>Statement</h3>
        {lines.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>Type</th><th>Detail</th><th>Debit</th><th>Credit</th><th>Running balance</th><th>Source</th></tr></thead>
              <tbody>
                <tr>
                  <td>—</td><td>OPENING</td><td>Opening balance</td>
                  <td className="num">{party.openingBalancePaise < 0n ? inr(Number(-BigInt(party.openingBalancePaise)) / 100) : '—'}</td>
                  <td className="num">{party.openingBalancePaise > 0n ? inr(Number(BigInt(party.openingBalancePaise)) / 100) : '—'}</td>
                  <td className="num">{inr(Number(running) / 100)}</td><td className="muted">manual</td>
                </tr>
                {lines.map((l, i) => {
                  running += l.credit - l.debit;
                  return (
                    <tr key={i}>
                      <td>{fmtDate(l.date)}</td>
                      <td><b>{l.kind}</b></td>
                      <td>{l.label}</td>
                      <td className="num">{Number(l.debit) ? inr(Number(l.debit) / 100) : '—'}</td>
                      <td className="num">{Number(l.credit) ? inr(Number(l.credit) / 100) : '—'}</td>
                      <td className="num">{inr(Number(running) / 100)}</td>
                      <td className="muted">{l.ref}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">No bills or payments yet — the opening balance is the whole story.</p>}
        <p className="muted mt8">Debit = money out of the payable (payment to them) · Credit = money into the payable (a bill, a receipt). Positive balance = we owe them.</p>
      </div>
    </>
  );
}
