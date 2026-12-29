import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { logActivity } from '@/lib/log';
import { PARTY_KINDS, partyBalances, allocatedByBill, ageingBuckets, AccountingError } from '@/lib/accounting/parties';

export const dynamic = 'force-dynamic';

// GET: parties with derived balances (payable-positive) and bill ageing.
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ parties: [] });

  const [parties, bills, payments] = await Promise.all([
    db.party.findMany({ where: { farmId: user.farmId }, orderBy: { name: 'asc' } }),
    db.bill.findMany({ where: { farmId: user.farmId }, orderBy: { date: 'desc' } }),
    db.payment.findMany({ where: { farmId: user.farmId }, orderBy: { date: 'desc' } }),
  ]);

  const allocated = allocatedByBill(payments);
  const balances = partyBalances({ parties, bills, payments });
  const billsByParty = new Map();
  for (const b of bills) {
    if (!billsByParty.has(b.partyId)) billsByParty.set(b.partyId, []);
    billsByParty.get(b.partyId).push({ ...b, outstandingPaise: BigInt(b.totalPaise) - (allocated.get(b.id) || 0n) });
  }

  const rows = balances.map((p) => {
    const age = ageingBuckets({ bills: billsByParty.get(p.id) || [] });
    return {
      id: p.id,
      kind: p.kind,
      name: p.name,
      payablePaise: Number(p.payablePaise),
      openingBalancePaise: Number(p.openingBalancePaise),
      billsTotalPaise: Number(p.billsTotalPaise),
      openBills: (billsByParty.get(p.id) || []).filter((b) => b.outstandingPaise > 0n).length,
      ageing: { d0_30: Number(age.d0_30), d31_60: Number(age.d31_60), d61_90: Number(age.d61_90), d90p: Number(age.d90p), totalPaise: Number(age.totalPaise) },
    };
  });
  return Response.json({ parties: rows });
}

// POST: create a party. Opening balances are EXPLICIT and owner-approved
// (skills/accounting: a payment never silently becomes an advance).
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — parties belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const kind = String(body.kind || '').toUpperCase();
  if (!PARTY_KINDS.includes(kind)) return Response.json({ error: 'kind must be FARMER, VENDOR or OTHER' }, { status: 400 });
  const name = String(body.name || '').trim();
  if (!name) return Response.json({ error: 'Party name is required' }, { status: 400 });

  let openingBalancePaise = 0n;
  if (body.openingBalance != null && body.openingBalance !== '') {
    try {
      openingBalancePaise = toPaise(body.openingBalance);
    } catch {
      return Response.json({ error: 'Opening balance is not a valid rupee amount' }, { status: 400 });
    }
  }

  const gstin = String(body.gstin || '').trim().toUpperCase() || null;
  if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) {
    return Response.json({ error: 'GSTIN does not look valid (15 characters, e.g. 27ABCDE1234F1Z5)' }, { status: 400 });
  }

  try {
    const party = await db.party.create({
      data: {
        farmId: user.farmId,
        kind,
        name: name.slice(0, 120),
        phone: String(body.phone || '').trim().slice(0, 20) || null,
        gstin,
        address: String(body.address || '').trim().slice(0, 300) || null,
        openingBalancePaise,
        notes: String(body.notes || '').trim().slice(0, 300) || null,
      },
    });
    await logActivity({
      farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
      action: 'erp.party.create',
      detail: `${kind} "${name}"${openingBalancePaise !== 0n ? ` · opening balance ₹${Number(openingBalancePaise) / 100}` : ''}`,
    });
    return Response.json({ ok: true, partyId: party.id }, { status: 201 });
  } catch (e) {
    if (e instanceof AccountingError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
