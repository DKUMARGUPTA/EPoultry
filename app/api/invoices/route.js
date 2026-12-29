import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { logActivity } from '@/lib/log';
import { buildInvoice, nextInvoiceNo, BIRD_SALE } from '@/lib/gst';
import { splitTax, resolveTaxRate, buildSalePosting, InvoiceError } from '@/lib/accounting/invoice';
import { postEntryCore, LedgerError } from '@/lib/ledger/postEntry';

export const dynamic = 'force-dynamic';

// GET: invoices (list).
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ invoices: [], gstReady: false });
  const [invoices, taxRates] = await Promise.all([
    db.invoice.findMany({ where: { farmId: user.farmId }, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 100 }),
    db.taxRate.findMany({ where: { OR: [{ farmId: user.farmId }, { farmId: null }] } }),
  ]);
  const rate = resolveTaxRate({ rates: taxRates, code: BIRD_SALE, farmId: user.farmId, date: new Date() });
  return Response.json({
    invoices: invoices.map((i) => ({
      id: i.id, invoiceNo: i.invoiceNo, date: i.date, partyId: i.partyId,
      buyerName: i.buyerName, buyerPhone: i.buyerPhone, buyerGstin: i.buyerGstin, placeOfSupply: i.placeOfSupply,
      taxStream: i.taxStream, taxablePaise: Number(i.taxablePaise), taxPaise: Number(i.taxPaise),
      cgstPaise: Number(i.cgstPaise), sgstPaise: Number(i.sgstPaise), igstPaise: Number(i.igstPaise),
      grandPaise: Number(i.grandPaise), ratePct: i.ratePct, actor: i.actor,
    })),
    gstReady: !!rate,
    gstRate: rate ? { code: rate.code, name: rate.name, ratePct: rate.ratePct, hsnCode: rate.hsnCode, farmScoped: rate.farmId != null } : null,
  });
}

// POST: create a bird-sale invoice (owner decision 2026-12-28: birds only).
// GST rate comes from a TaxRate ROW — none effective → invoicing BLOCKED (the
// feature stays off until the farm's CA enters the verified rate; no defaults,
// gotcha "GST rates are facts, not guesses"). Cash sale posts 1010 / 4020 / 2100.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — invoices belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid invoice date' }, { status: 400 });

  const taxRates = await db.taxRate.findMany({ where: { OR: [{ farmId: user.farmId }, { farmId: null }] } });
  const rateRow = resolveTaxRate({ rates: taxRates, code: BIRD_SALE, farmId: user.farmId, date });
  if (!rateRow) {
    return Response.json({
      error: 'No GST rate is configured for bird sales — ask your CA to verify the current CBIC notification, then add a BIRD_SALE rate on the Settings → Tax Rates panel. Invoicing stays off until then (the app never guesses tax law).',
    }, { status: 409 });
  }

  const taxStream = String(body.taxStream || '').toUpperCase();
  if (!['CGST_SGST', 'IGST'].includes(taxStream)) {
    return Response.json({ error: 'taxStream must be CGST_SGST or IGST — chosen explicitly, never inferred' }, { status: 400 });
  }

  const buyerName = String(body.buyerName || '').trim().slice(0, 120);
  if (!buyerName) return Response.json({ error: 'Buyer name is required' }, { status: 400 });

  let partyId = null;
  if (body.partyId) {
    partyId = Number(body.partyId);
    const party = await db.party.findUnique({ where: { id: partyId } });
    if (!party || party.farmId !== user.farmId) return Response.json({ error: 'Party not found' }, { status: 404 });
  }

  if (!Array.isArray(body.items) || !body.items.length) return Response.json({ error: 'At least one invoice line is required' }, { status: 400 });

  // Build pure invoice lines in paise — unit price from rupee strings, derived HERE.
  const itemsPaise = [];
  for (const it of body.items) {
    const qty = Number(it?.qty);
    if (!Number.isInteger(qty) || qty <= 0) return Response.json({ error: 'Line quantity must be a whole number of birds (or units)' }, { status: 400 });
    let unitPricePaise;
    try {
      unitPricePaise = toPaise(String(it?.unitPrice ?? ''));
    } catch {
      return Response.json({ error: `Line "${String(it?.description || '')}": unit price is not a valid rupee amount` }, { status: 400 });
    }
    itemsPaise.push({ description: String(it?.description || '').trim().slice(0, 160) || 'live birds', qty, unitPricePaise, unit: String(it?.unit || 'NOS'), hsnCode: rateRow.hsnCode || it?.hsnCode || null });
  }
  if (itemsPaise.some((i) => !i.description)) return Response.json({ error: 'Every line needs a description' }, { status: 400 });

  try {
    const result = await db.$transaction(async (tx) => {
      // Per-farm sequential number: count this farm's invoices in the month + 1.
      // Unique (farmId, invoiceNo) is the real guard; retry on the rare race.
      const ym = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
      let invoiceNo = null;
      let invoice = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const count = await tx.invoice.count({ where: { farmId: user.farmId, invoiceNo: { startsWith: `INV-${ym}` } } });
        invoiceNo = nextInvoiceNo('INV', ym, count + 1);
        const dup = await tx.invoice.findUnique({ where: { farmId_invoiceNo: { farmId: user.farmId, invoiceNo } } });
        if (!dup) break;
      }
      const inv = buildInvoice({
        invoiceNo,
        date,
        party: { name: buyerName, phone: String(body.buyerPhone || '').trim().slice(0, 20) || null, gstin: String(body.buyerGstin || '').trim().toUpperCase() || null },
        items: itemsPaise,
        taxRatePct: rateRow.ratePct,
        unit: 'NOS',
        notes: String(body.notes || '').trim().slice(0, 300) || null,
        placeOfSupply: String(body.placeOfSupply || '').trim().slice(0, 60) || null,
      });
      const split = splitTax({ taxPaise: inv.taxPaise, taxStream });

      // The sale posting: DR 1010 cash / CR 4020 bird sales + 2100 GST output.
      const saleLines = buildSalePosting({ grandPaise: inv.grandPaise, taxablePaise: inv.subtotalPaise, taxPaise: inv.taxPaise, memo: `bird sale ${invoiceNo}` });
      const entry = await postEntryCore(tx, {
        farmId: user.farmId,
        date,
        memo: `Bird sale invoice ${invoiceNo} — ${buyerName}`,
        sourceType: 'BIRD_SALE',
        sourceId: null, // patched to the invoice id right after creation
        userId: user.id,
        actor: user.name,
        lines: saleLines,
      });

      invoice = await tx.invoice.create({
        data: {
          farmId: user.farmId,
          invoiceNo,
          partyId,
          buyerName,
          buyerPhone: String(body.buyerPhone || '').trim().slice(0, 20) || null,
          buyerGstin: String(body.buyerGstin || '').trim().toUpperCase() || null,
          placeOfSupply: String(body.placeOfSupply || '').trim().slice(0, 60) || null,
          taxStream,
          date,
          lines: JSON.stringify(inv.lines.map((l) => ({ ...l, unitPricePaise: Number(l.unitPricePaise), lineTotalPaise: Number(l.lineTotalPaise), taxPaise: Number(l.taxPaise), grandPaise: Number(l.grandPaise) }))),
          taxablePaise: inv.subtotalPaise,
          taxPaise: inv.taxPaise,
          cgstPaise: split.cgstPaise,
          sgstPaise: split.sgstPaise,
          igstPaise: split.igstPaise,
          grandPaise: inv.grandPaise,
          ratePct: rateRow.ratePct,
          entryId: entry.id,
          userId: user.id,
          actor: user.name,
        },
      });
      // Backfill the invoice id onto the entry's sourceId (audit traceability).
      await tx.journalEntry.update({ where: { id: entry.id }, data: { sourceId: invoice.id } });
      await tx.activityLog.create({
        data: {
          farmId: user.farmId, userId: user.id, actor: user.name,
          action: 'erp.invoice.create',
          detail: `${invoiceNo} — ${buyerName}: ₹${Number(inv.grandPaise) / 100} @ ${rateRow.ratePct}% ${taxStream}`,
        },
      });
      return invoice;
    });
    return Response.json({ ok: true, invoiceId: result.id, invoiceNo: result.invoiceNo }, { status: 201 });
  } catch (e) {
    if (e instanceof InvoiceError) return Response.json({ error: e.message }, { status: 400 });
    if (e instanceof LedgerError) return Response.json({ error: e.message }, { status: 400 });
    if (e?.code === 'P2002') return Response.json({ error: 'Invoice number collision — retry' }, { status: 409 });
    throw e;
  }
}
