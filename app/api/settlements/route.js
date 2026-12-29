import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { logActivity } from '@/lib/log';
import { postEntryCore, LedgerError } from '@/lib/ledger/postEntry';
import { settlementGaps, buildSettlementLines, AccountingError } from '@/lib/accounting/settlement';

export const dynamic = 'force-dynamic';

// POST: post a farmer settlement at flock close (skills/accounting).
//   • GAP GATE: every day 1..N of the flock's life needs a DailyEntry — missing
//     days are returned listed and the settlement is refused (absent ≠ zero).
//   • One settlement per flock — idempotent on (SETTLEMENT, flockId); a repost
//     is rejected (reverse the original instead, OWNER only).
//   • Components: [{side: DEBIT|CREDIT, accountCode (farm COA dropdown),
//     description, amountPaise}] — the business formula stays owner-owned;
//     Farmer Payable 2010 is the balancing leg built by the lib.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — settlements belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const flockId = Number(body.flockId);
  if (!Number.isInteger(flockId)) return Response.json({ error: 'flockId is required' }, { status: 400 });
  const flock = await db.flock.findUnique({ where: { id: flockId } });
  if (!flock || flock.farmId !== user.farmId) return Response.json({ error: 'Flock not found' }, { status: 404 });

  const partyId = Number(body.partyId);
  if (!Number.isInteger(partyId)) return Response.json({ error: 'partyId (the farmer) is required' }, { status: 400 });
  const party = await db.party.findUnique({ where: { id: partyId } });
  if (!party || party.farmId !== user.farmId) return Response.json({ error: 'Party not found' }, { status: 404 });
  if (party.kind !== 'FARMER') return Response.json({ error: 'Settlements post against a FARMER party' }, { status: 400 });

  const endDay = Math.max(1, Math.floor((Date.now() - new Date(flock.startDate).getTime()) / 86400000) + 1);
  const entries = await db.dailyEntry.findMany({ where: { flockId }, select: { dayNumber: true, date: true } });
  const missing = settlementGaps({ entries, endDay });
  if (missing.length) {
    return Response.json({
      error: `Settlement blocked — the flock is missing DailyEntry rows for ${missing.length} day(s) (${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}). Absent days are not zeros: fill the entries first.`,
      missingDays: missing,
    }, { status: 409 });
  }

  const existing = await db.journalEntry.findFirst({ where: { farmId: user.farmId, sourceType: 'SETTLEMENT', sourceId: flockId, status: 'POSTED' } });
  if (existing) {
    return Response.json({ error: `Flock ${flock.code} already has a settlement (entry #${existing.id}). Reverse it first if the settlement must be redone.` }, { status: 409 });
  }

  let amountTotal = 0n;
  try {
    const components = (Array.isArray(body.components) ? body.components : []).map((c) => {
      const paise = toPaise(c?.amount ?? 0);
      amountTotal += paise;
      return { side: c?.side, accountCode: c?.accountCode, description: c?.description, amountPaise: paise };
    });
    if (amountTotal <= 0n) return Response.json({ error: 'Settlement needs at least one component with an amount' }, { status: 400 });

    const lines = buildSettlementLines({ components, farmerPartyName: party.name });
    const date = body.date ? new Date(body.date) : new Date();
    if (isNaN(date.getTime())) return Response.json({ error: 'Invalid settlement date' }, { status: 400 });

    const entry = await db.$transaction(async (tx) => {
      const e = await postEntryCore(tx, {
        farmId: user.farmId,
        date,
        memo: `Farmer settlement — ${flock.code} → ${party.name}`,
        sourceType: 'SETTLEMENT',
        sourceId: flockId,
        userId: user.id,
        actor: user.name,
        lines,
      });
      await tx.activityLog.create({
        data: {
          farmId: user.farmId, userId: user.id, actor: user.name,
          action: 'erp.settlement.post',
          detail: `${flock.code} → ${party.name}: entry #${e.id} · ${components.length} component(s)`,
        },
      });
      return e;
    });
    return Response.json({ ok: true, entryId: entry.id }, { status: 201 });
  } catch (e) {
    if (e instanceof AccountingError) return Response.json({ error: e.message }, { status: 400 });
    if (e instanceof LedgerError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
