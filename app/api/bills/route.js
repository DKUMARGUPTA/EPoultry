import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise, assertPaise } from '@/lib/money';
import { logActivity } from '@/lib/log';
import { AccountingError } from '@/lib/accounting/parties';

export const dynamic = 'force-dynamic';

// GET: bills with derived outstanding and status (from payment allocations).
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ bills: [] });

  const url = new URL(req.url);
  const partyId = url.searchParams.get('partyId');
  const [bills, payments] = await Promise.all([
    db.bill.findMany({
      where: { farmId: user.farmId, ...(partyId ? { partyId: Number(partyId) } : {}) },
      include: { party: { select: { id: true, name: true, kind: true } } },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: 300,
    }),
    db.payment.findMany({ where: { farmId: user.farmId }, orderBy: { date: 'desc' } }),
  ]);

  const allocated = allocatedOf(payments);
  return Response.json({
    bills: bills.map((b) => {
      const alloc = allocated.get(b.id) || 0n;
      const outstanding = BigInt(b.totalPaise) - alloc;
      return {
        id: b.id, billNo: b.billNo, date: b.date, dueDate: b.dueDate,
        party: b.party, subtotalPaise: Number(b.subtotalPaise), taxPaise: Number(b.taxPaise),
        totalPaise: Number(b.totalPaise), allocatedPaise: Number(alloc), outstandingPaise: Number(outstanding),
        status: outstanding <= 0n ? 'PAID' : alloc > 0n ? 'PARTIAL' : 'OPEN',
        notes: b.notes,
      };
    }),
  });
}

function allocatedOf(payments) {
  const map = new Map();
  for (const p of payments) {
    for (const a of JSON.parse(p.allocations || '[]')) {
      const id = Number(a.billId);
      map.set(id, (map.get(id) || 0n) + (typeof a.amountPaise === 'bigint' ? a.amountPaise : BigInt(Math.round(Number(a.amountPaise) || 0))));
    }
  }
  return map;
}

// POST: record a vendor/farmer bill. Bills are subledger facts — the GL posting
// for goods happens at stock-in; service bills reach the GL via an owner voucher.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — bills belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const partyId = Number(body.partyId);
  if (!Number.isInteger(partyId)) return Response.json({ error: 'partyId is required' }, { status: 400 });
  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party || party.farmId !== user.farmId) return Response.json({ error: 'Party not found' }, { status: 404 });

  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid bill date' }, { status: 400 });
  const dueDate = body.dueDate ? new Date(body.dueDate) : null;
  if (dueDate && isNaN(dueDate.getTime())) return Response.json({ error: 'Invalid due date' }, { status: 400 });

  // Lines: [{description, qty, unitPrice, taxable, tax}] — rupee strings from the
  // form; totals re-derived HERE (the client never dictates the money).
  const lines = [];
  let subtotalPaise = 0n;
  let taxPaise = 0n;
  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  if (!rawLines.length) return Response.json({ error: 'At least one bill line is required' }, { status: 400 });
  for (const l of rawLines) {
    const description = String(l?.description || '').trim().slice(0, 160);
    if (!description) return Response.json({ error: 'Every line needs a description' }, { status: 400 });
    const qty = Number(l?.qty ?? 1);
    if (!Number.isFinite(qty) || qty <= 0) return Response.json({ error: 'Line quantity must be a positive number' }, { status: 400 });
    let taxable, tax;
    const taxableSrc = l?.taxable != null ? l.taxable : (l?.unitPrice != null ? String(Number(l.unitPrice) * qty) : '0');
    try {
      taxable = toPaise(String(taxableSrc));
    } catch {
      return Response.json({ error: `Line "${description}": taxable amount is not a valid rupee value` }, { status: 400 });
    }
    try {
      tax = toPaise(l?.tax ?? 0);
    } catch {
      return Response.json({ error: `Line "${description}": tax is not a valid rupee value` }, { status: 400 });
    }
    if (taxable < 0n || tax < 0n) return Response.json({ error: `Line "${description}": amounts cannot be negative` }, { status: 400 });
    subtotalPaise += taxable;
    taxPaise += tax;
    lines.push({ description, qty, taxablePaise: Number(taxable), taxPaise: Number(tax), grandPaise: Number(taxable + tax) });
  }
  const totalPaise = subtotalPaise + taxPaise;
  if (totalPaise <= 0n) return Response.json({ error: 'Bill total must be greater than 0' }, { status: 400 });

  try {
    const bill = await db.bill.create({
      data: {
        farmId: user.farmId,
        partyId,
        billNo: String(body.billNo || '').trim().slice(0, 60) || null,
        date,
        dueDate,
        lines: JSON.stringify(lines),
        subtotalPaise: assertPaise(subtotalPaise),
        taxPaise: assertPaise(taxPaise),
        totalPaise: assertPaise(totalPaise),
        notes: String(body.notes || '').trim().slice(0, 300) || null,
        userId: user.id,
        actor: user.name,
      },
    });
    await logActivity({
      farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
      action: 'erp.bill.create',
      detail: `Bill ${body.billNo || `#${bill.id}`} — ${party.name}: ₹${Number(totalPaise) / 100}${dueDate ? ` · due ${dueDate.toISOString().slice(0, 10)}` : ''}`,
    });
    return Response.json({ ok: true, billId: bill.id, totalPaise: Number(totalPaise) }, { status: 201 });
  } catch (e) {
    if (e instanceof AccountingError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
