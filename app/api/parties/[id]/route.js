import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { allocatedByBill, ageingBuckets } from '@/lib/accounting/parties';

export const dynamic = 'force-dynamic';

// GET: one party's statement — every bill, every payment, derived outstanding,
// ageing. Cross-farm ids return 404 (no existence leak).
export async function GET(req, { params }) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const { id } = await params;
  const partyId = Number(id);
  if (!Number.isInteger(partyId)) return Response.json({ error: 'Party not found' }, { status: 404 });

  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party || party.farmId !== user.farmId) return Response.json({ error: 'Party not found' }, { status: 404 });

  const [bills, payments] = await Promise.all([
    db.bill.findMany({ where: { partyId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }),
    db.payment.findMany({ where: { partyId }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }),
  ]);

  const allocated = allocatedByBill(payments);
  const billRows = bills.map((b) => {
    const alloc = allocated.get(b.id) || 0n;
    const outstanding = BigInt(b.totalPaise) - alloc;
    const status = outstanding <= 0n ? 'PAID' : alloc > 0n ? 'PARTIAL' : 'OPEN';
    const overdue = outstanding > 0n && b.dueDate && new Date(b.dueDate).getTime() < Date.now();
    return {
      id: b.id, billNo: b.billNo, date: b.date, dueDate: b.dueDate,
      subtotalPaise: Number(b.subtotalPaise), taxPaise: Number(b.taxPaise), totalPaise: Number(b.totalPaise),
      allocatedPaise: Number(alloc), outstandingPaise: Number(outstanding), status, overdue,
      lines: JSON.parse(b.lines || '[]'), notes: b.notes,
    };
  });
  const age = ageingBuckets({ bills: billRows.map((b) => ({ ...b, outstandingPaise: BigInt(b.outstandingPaise) })) });
  return Response.json({
    party: { id: party.id, kind: party.kind, name: party.name, phone: party.phone, gstin: party.gstin, address: party.address, openingBalancePaise: Number(party.openingBalancePaise), notes: party.notes },
    bills: billRows,
    payments: payments.map((p) => ({
      id: p.id, direction: p.direction, amountPaise: Number(p.amountPaise), mode: p.mode, refNo: p.refNo,
      date: p.date, allocations: JSON.parse(p.allocations || '[]'), notes: p.notes, sourceType: p.sourceType, actor: p.actor,
    })),
    ageing: { d0_30: Number(age.d0_30), d31_60: Number(age.d31_60), d61_90: Number(age.d61_90), d90p: Number(age.d90p), totalPaise: Number(age.totalPaise) },
  });
}
