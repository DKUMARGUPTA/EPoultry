import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { inr, fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PrintButton } from '@/components/accounting-client';

export const dynamic = 'force-dynamic';

// Printable invoice view (server component; print button is client-light — a
// plain link back plus the browser's print dialog covers the farm's need).
export default async function InvoiceViewPage({ params }) {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const { id } = await params;
  const invoiceId = Number(id);
  if (!user.farmId || !Number.isInteger(invoiceId)) {
    return <div className="card"><p>Invoice not found.</p><Link className="link" href="/invoices">← Back to invoices</Link></div>;
  }
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, include: { farm: true } });
  if (!invoice || invoice.farmId !== user.farmId) {
    return <div className="card"><p>Invoice not found.</p><Link className="link" href="/invoices">← Back to invoices</Link></div>;
  }
  const lines = JSON.parse(invoice.lines || '[]');

  return (
    <div className="card" style={{ maxWidth: 760, margin: '0 auto', padding: 30 }}>
      <div className="flex-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 20 }}>{invoice.farm.name}</div>
          <div className="muted" style={{ fontSize: 12 }}>{invoice.farm.ownerName ? `Proprietor: ${invoice.farm.ownerName}` : ''}{invoice.farm.city ? ` · ${invoice.farm.city}` : ''}</div>
          {invoice.farm.phone && <div className="muted" style={{ fontSize: 12 }}>{invoice.farm.phone}</div>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>TAX INVOICE</div>
          <div style={{ fontSize: 13 }}><b>{invoice.invoiceNo}</b></div>
          <div className="muted" style={{ fontSize: 12 }}>Date: {fmtDate(invoice.date)}</div>
          <div className="muted" style={{ fontSize: 12 }}>Place of supply: {invoice.placeOfSupply || '—'}</div>
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--border)', margin: '14px 0' }} />
      <div style={{ fontSize: 13 }}>
        <b>Buyer:</b> {invoice.buyerName}
        {invoice.buyerPhone ? ` · ${invoice.buyerPhone}` : ''}
        {invoice.buyerGstin ? <><br /><b>GSTIN:</b> {invoice.buyerGstin}</> : null}
      </div>

      <div className="tblwrap mt8">
        <table className="tbl">
          <thead><tr><th>#</th><th>Description</th><th>HSN</th><th>Qty</th><th>Unit price</th><th>Taxable</th><th>GST</th><th>Total</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{l.description}</td>
                <td>{l.hsnCode || '—'}</td>
                <td className="num">{l.qty} {l.unit || 'NOS'}</td>
                <td className="num">{inr(Number(l.unitPricePaise) / 100)}</td>
                <td className="num">{inr(Number(l.lineTotalPaise) / 100)}</td>
                <td className="num">{inr(Number(l.taxPaise) / 100)} <span className="muted">@{l.ratePct}%</span></td>
                <td className="num">{inr(Number(l.grandPaise) / 100)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <table style={{ minWidth: 260, fontSize: 13 }}>
          <tbody>
            <tr><td style={{ padding: '3px 8px' }}>Taxable value</td><td className="num" style={{ padding: '3px 8px' }}>{inr(Number(invoice.taxablePaise) / 100)}</td></tr>
            {invoice.taxStream === 'IGST' ? (
              <tr><td style={{ padding: '3px 8px' }}>IGST</td><td className="num" style={{ padding: '3px 8px' }}>{inr(Number(invoice.igstPaise) / 100)}</td></tr>
            ) : (
              <>
                <tr><td style={{ padding: '3px 8px' }}>CGST</td><td className="num" style={{ padding: '3px 8px' }}>{inr(Number(invoice.cgstPaise) / 100)}</td></tr>
                <tr><td style={{ padding: '3px 8px' }}>SGST</td><td className="num" style={{ padding: '3px 8px' }}>{inr(Number(invoice.sgstPaise) / 100)}</td></tr>
              </>
            )}
            <tr style={{ borderTop: '1px solid var(--border)' }}><td style={{ padding: '5px 8px', fontWeight: 800 }}>Grand total</td><td className="num" style={{ padding: '5px 8px', fontWeight: 800 }}>{inr(Number(invoice.grandPaise) / 100)}</td></tr>
          </tbody>
        </table>
      </div>

      {invoice.notes && <p className="muted" style={{ fontSize: 12 }}>Notes: {invoice.notes}</p>}
      <p className="muted" style={{ fontSize: 11, marginTop: 16 }}>
        Tax computed from the farm's verified TaxRate row ({invoice.ratePct}%) — the application never hardcodes tax law.
        Goods once sold are not returnable; subject to local jurisdiction.
      </p>
      <div className="flex-between mt8 no-print">
        <Link className="btn b-grey sm" href="/invoices">← Invoices</Link>
        <PrintButton />
      </div>
    </div>
  );
}
