import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { resolveTaxRate } from '@/lib/accounting/invoice';
import { BIRD_SALE } from '@/lib/gst';
import { InvoiceForm } from '@/components/accounting-client';
import { SectionCard, Empty } from '@/components/charts';
import { inr, fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function InvoicesPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const farmId = user?.farmId || null;
  const farm = farmId ? await db.farm.findUnique({ where: { id: farmId } }) : null;

  if (farmId && !featureEnabled(farm?.plan || 'FREE', 'accountingModule')) {
    return (
      <>
        <h1 className="page-title">Invoices</h1>
        <div className="page-sub">GST bird-sale invoices — rates from the TaxRate table, never hardcoded</div>
        <div className="card"><Empty>The Accounting module is part of the <b>Pro</b> plan.<br /><br /><Link className="btn b-blue" href="/pricing">See Plans &amp; Upgrade</Link></Empty></div>
      </>
    );
  }
  if (!farmId) {
    return (
      <>
        <h1 className="page-title">Invoices</h1>
        <div className="page-sub">GST bird-sale invoices — rates from the TaxRate table, never hardcoded</div>
        <div className="card"><Empty>Invoices belong to a farm — your account has no farm context.</Empty></div>
      </>
    );
  }

  const [invoices, taxRates, parties] = await Promise.all([
    db.invoice.findMany({ where: { farmId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }),
    db.taxRate.findMany({ where: { OR: [{ farmId }, { farmId: null }] } }),
    db.party.findMany({ where: { farmId }, orderBy: { name: 'asc' } }),
  ]);
  const rate = resolveTaxRate({ rates: taxRates, code: BIRD_SALE, farmId, date: new Date() });
  const totalSales = invoices.reduce((a, i) => a + BigInt(i.grandPaise), 0n);
  const totalTax = invoices.reduce((a, i) => a + BigInt(i.taxPaise), 0n);

  return (
    <>
      <div className="flex-between">
        <div>
          <h1 className="page-title">Invoices</h1>
          <div className="page-sub">GST bird-sale invoices — bird sales first (owner decision 2026-12-28); rates live in the TaxRate table</div>
        </div>
      </div>

      <div className="stats">
        <div className="stat"><div className="v">{invoices.length}</div><div className="l">Invoices</div></div>
        <div className="stat"><div className="v">{inr(Number(totalSales) / 100)}</div><div className="l">Invoiced (incl. GST)</div></div>
        <div className="stat"><div className="v">{inr(Number(totalTax) / 100)}</div><div className="l">GST collected</div></div>
        <div className="stat"><div className="v">{rate ? `${rate.ratePct}%` : 'off'}</div><div className="l">Active rate</div></div>
      </div>

      <SectionCard title="Create a bird-sale invoice" right={<span className="muted">cash sale · posts Cash / Bird Sales / GST Output</span>}>
        <InvoiceForm
          gstReady={!!rate}
          gstRate={rate ? { ratePct: rate.ratePct, hsnCode: rate.hsnCode, farmScoped: rate.farmId != null } : null}
          parties={parties.map((p) => ({ id: p.id, name: p.name }))}
        />
      </SectionCard>

      <SectionCard title="Invoices" right={<span className="muted">{invoices.length} total</span>}>
        {invoices.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Invoice</th><th>Date</th><th>Buyer</th><th>Taxable</th><th>GST</th><th>Grand total</th><th>Stream</th><th></th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td><b>{i.invoiceNo}</b></td>
                    <td>{fmtDate(i.date)}</td>
                    <td>{i.buyerName}</td>
                    <td className="num">{inr(Number(i.taxablePaise) / 100)}</td>
                    <td className="num">{inr(Number(i.taxPaise) / 100)} <span className="muted">@{i.ratePct}%</span></td>
                    <td className="num"><b>{inr(Number(i.grandPaise) / 100)}</b></td>
                    <td className="muted">{i.taxStream === 'IGST' ? 'IGST' : 'CGST+SGST'}</td>
                    <td><Link className="link" href={`/invoices/${i.id}`}>Open →</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No invoices yet. {rate ? 'Create the first one above.' : 'Add a CA-verified GST rate in Settings → Tax rates to enable invoicing.'}</Empty>}
      </SectionCard>
    </>
  );
}
