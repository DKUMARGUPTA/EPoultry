import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { logActivity } from '@/lib/log';
import { postEntryCore, LedgerError } from '@/lib/ledger/postEntry';
import {
  PAYMENT_MODES, PAYMENT_DIRECTIONS, validateAllocations, allocatedByBill,
  controlAccountForParty, AccountingError,
} from '@/lib/accounting/parties';

export const dynamic = 'force-dynamic';

// Cash/Bank account by payment mode (skills/accounts map — 1010 cash, 1020 bank/UPI/cheque).
function cashAccountForMode(mode) {
  return mode === 'CASH' ? '1010' : '1020';
}

// GET: recent payments with their allocations.
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ payments: [] });
  const payments = await db.payment.findMany({
    where: { farmId: user.farmId },
    include: { party: { select: { id: true, name: true, kind: true } } },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  return Response.json({
    payments: payments.map((p) => ({
      id: p.id, direction: p.direction, amountPaise: Number(p.amountPaise), mode: p.mode, refNo: p.refNo,
      date: p.date, party: p.party, allocations: JSON.parse(p.allocations || '[]'), notes: p.notes,
      sourceType: p.sourceType, actor: p.actor,
    })),
  });
}

// POST: record a payment and post its GL leg atomically.
//   OUT (we pay):  DR control (2010 farmer / 2020 vendor) · CR 1010 cash / 1020 bank
//   IN  (they pay): DR 1010 / 1020 · CR control — recoveries / advance refunds.
// FARMER/OTHER-kind parties: OTHER carries no GL posting (recorded scope decision);
// allocations are mandatory and must sum exactly (skills/accounting).
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — payments belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const partyId = Number(body.partyId);
  if (!Number.isInteger(partyId)) return Response.json({ error: 'partyId is required' }, { status: 400 });
  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party || party.farmId !== user.farmId) return Response.json({ error: 'Party not found' }, { status: 404 });

  const direction = String(body.direction || '').toUpperCase();
  if (!PAYMENT_DIRECTIONS.includes(direction)) return Response.json({ error: 'direction must be OUT (we pay) or IN (we receive)' }, { status: 400 });
  const mode = String(body.mode || '').toUpperCase();
  if (!PAYMENT_MODES.includes(mode)) return Response.json({ error: 'mode must be CASH, UPI, BANK or CHEQUE' }, { status: 400 });

  let amountPaise;
  try {
    amountPaise = toPaise(body.amount);
  } catch {
    return Response.json({ error: 'Amount is not a valid rupee amount' }, { status: 400 });
  }
  if (amountPaise <= 0n) return Response.json({ error: 'Amount must be greater than 0' }, { status: 400 });

  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid payment date' }, { status: 400 });

  try {
    const result = await db.$transaction(async (tx) => {
      // Outstanding per bill of THIS party, computed inside the tx (no stale reads).
      const [partyBills, partyPayments] = await Promise.all([
        tx.bill.findMany({ where: { partyId, farmId: user.farmId } }),
        tx.payment.findMany({ where: { partyId, farmId: user.farmId } }),
      ]);
      const allocated = allocatedByBill(partyPayments);
      const outstandingByBill = new Map();
      for (const b of partyBills) outstandingByBill.set(b.id, BigInt(b.totalPaise) - (allocated.get(b.id) || 0n));

      const allocations = validateAllocations({ amountPaise, allocations: body.allocations, outstandingByBill });

      const payment = await tx.payment.create({
        data: {
          farmId: user.farmId,
          partyId,
          direction,
          amountPaise,
          mode,
          refNo: String(body.refNo || '').trim().slice(0, 60) || null,
          date,
          allocations: JSON.stringify(allocations.map((a) => ({ billId: a.billId, amountPaise: Number(a.amountPaise) }))),
          notes: String(body.notes || '').trim().slice(0, 300) || null,
          userId: user.id,
          actor: user.name,
        },
      });

      // GL posting — control account by party kind; OTHER parties are subledger-only.
      const control = controlAccountForParty(party.kind);
      const cash = cashAccountForMode(mode);
      if (control) {
        const lines = direction === 'OUT'
          ? [
              { accountCode: control, debitPaise: amountPaise, creditPaise: 0n, memo: `payment to ${party.name} (${mode})` },
              { accountCode: cash, debitPaise: 0n, creditPaise: amountPaise, memo: `payment to ${party.name} (${mode})` },
            ]
          : [
              { accountCode: cash, debitPaise: amountPaise, creditPaise: 0n, memo: `receipt from ${party.name} (${mode})` },
              { accountCode: control, debitPaise: 0n, creditPaise: amountPaise, memo: `receipt from ${party.name} (${mode})` },
            ];
        await postEntryCore(tx, {
          farmId: user.farmId,
          date,
          memo: `${direction === 'OUT' ? 'Payment' : 'Receipt'} ₹${Number(amountPaise) / 100} ${direction === 'OUT' ? 'to' : 'from'} ${party.name} · ${mode}${body.refNo ? ` · ref ${String(body.refNo).trim()}` : ''}`,
          sourceType: 'PAYMENT',
          sourceId: payment.id,
          userId: user.id,
          actor: user.name,
          lines,
        });
      }

      await tx.activityLog.create({
        data: {
          farmId: user.farmId, userId: user.id, actor: user.name,
          action: 'erp.payment.record',
          detail: `${direction} ₹${Number(amountPaise) / 100} ${direction === 'OUT' ? 'to' : 'from'} ${party.name} · ${mode} · ${allocations.length} bill(s) settled${control ? ' · posted to ledger' : ' (no GL posting for OTHER parties)'}`,
        },
      });
      return { payment, posted: !!control };
    });
    return Response.json({ ok: true, paymentId: result.payment.id, posted: result.posted }, { status: 201 });
  } catch (e) {
    if (e instanceof AccountingError) return Response.json({ error: e.message }, { status: 400 });
    if (e instanceof LedgerError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
