// TaulCam ERP Phase A — the ONE posting path into the double-entry ledger.
// (skills/ledger/SKILL.md + skills/_shared/conventions.md)
//
// Invariants enforced here, nowhere else:
//   1. Σ debit = Σ credit; >= 2 legs; each leg exactly one side > 0; no negatives.
//   2. Lines are immutable — corrections go through reverseEntry(), never edits.
//   3. Trial balance aggregates POSTED entries only (REVERSED entries excluded).
//   4. Every post/reverse writes an ActivityLog row in the SAME transaction.
//
// postEntry/reverseEntry accept any handle exposing $transaction and the journal
// models — the global prisma client (lib/db.js) or an interactive-transaction
// client — so callers can compose larger atomic flows around them.

import { assertPaise } from '../money.js';
import { yearMonthOf } from '../accounting/period.js';

export const SOURCE_TYPES = ['MANUAL', 'VOUCHER', 'DAILY_ENTRY', 'EGG_SALE', 'BIRD_SALE', 'SETTLEMENT', 'BILL', 'PAYMENT', 'STOCK_MOVE'];

export class LedgerError extends Error {
  constructor(message, code = 'LEDGER_INVALID') {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

// Pure validation — throws LedgerError on any violation; returns totals.
export function validateLines(lines) {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new LedgerError(`journal entry needs at least 2 legs, got ${Array.isArray(lines) ? lines.length : 'non-array'}`);
  }
  let totalDebitPaise = 0n;
  let totalCreditPaise = 0n;
  lines.forEach((l, i) => {
    const debit = assertPaise(l.debitPaise ?? 0n, `line[${i}].debitPaise`);
    const credit = assertPaise(l.creditPaise ?? 0n, `line[${i}].creditPaise`);
    if (debit < 0n || credit < 0n) throw new LedgerError(`line[${i}]: negative legs are not allowed`);
    const both = debit > 0n && credit > 0n;
    const none = debit === 0n && credit === 0n;
    if (both || none) throw new LedgerError(`line[${i}]: exactly one of debit/credit must be > 0`);
    if (!l.accountCode || typeof l.accountCode !== 'string') throw new LedgerError(`line[${i}]: accountCode is required`);
    totalDebitPaise += debit;
    totalCreditPaise += credit;
  });
  if (totalDebitPaise !== totalCreditPaise) {
    throw new LedgerError(`unbalanced entry: Σdebit ${totalDebitPaise} ≠ Σcredit ${totalCreditPaise} paise`);
  }
  return { totalDebitPaise, totalCreditPaise };
}

// Pure — the counter-legs for a reversal (sides swapped, memos kept).
export function reversalLines(lines) {
  return lines.map((l) => ({
    accountCode: l.accountCode,
    debitPaise: l.creditPaise ?? 0n,
    creditPaise: l.debitPaise ?? 0n,
    memo: l.memo ?? null,
  }));
}

// Core create+audit on an EXISTING transaction handle — lets callers compose a
// move + its posting inside ONE atomic flow (Phase B generators pass the tx of
// their wrapping db.$transaction). Validation order matches postEntry exactly.
// Period gate (Phase C): a CLOSED PostingPeriod rejects the post — the check
// runs on the SAME tx so it sees the caller's uncommitted close. No row = OPEN.
export async function postEntryCore(tx, { farmId, date = new Date(), memo, sourceType = 'MANUAL', sourceId = null, userId = null, actor = null, lines }) {
  if (!Number.isInteger(farmId)) throw new LedgerError('postEntry: farmId (integer) is required');
  const totals = validateLines(lines);
  if (!SOURCE_TYPES.includes(sourceType)) throw new LedgerError(`postEntry: unknown sourceType "${sourceType}"`);
  const closed = await tx.postingPeriod.findFirst({ where: { farmId, yearMonth: yearMonthOf(date), status: 'CLOSED' } });
  if (closed) {
    throw new LedgerError(
      `cannot post into ${closed.yearMonth} — that period is CLOSED${closed.closedAt ? ` (locked on ${new Date(closed.closedAt).toISOString().slice(0, 10)})` : ''}. Ask the owner to reopen the period first.`,
      'PERIOD_CLOSED'
    );
  }
  const entry = await tx.journalEntry.create({
    data: {
      farmId,
      date,
      memo,
      sourceType,
      sourceId,
      status: 'POSTED',
      userId,
      actor,
      lines: { create: lines.map((l) => ({ accountCode: l.accountCode, debitPaise: assertPaise(l.debitPaise ?? 0n), creditPaise: assertPaise(l.creditPaise ?? 0n), memo: l.memo ?? null })) },
    },
    include: { lines: true },
  });
  await tx.activityLog.create({
    data: { farmId, userId, actor: actor || 'system', action: 'ledger.post', detail: `${memo} · entry #${entry.id} · ${lines.length} legs` },
  });
  return entry;
}

// Post a balanced journal entry (farm-scoped) with its audit row, atomically.
// Period gate (Phase C): a CLOSED PostingPeriod rejects the post. No row = OPEN.
export async function postEntry(db, { farmId, date = new Date(), memo, sourceType = 'MANUAL', sourceId = null, userId = null, actor = null, lines }) {
  if (!Number.isInteger(farmId)) throw new LedgerError('postEntry: farmId (integer) is required');
  const totals = validateLines(lines);
  if (!SOURCE_TYPES.includes(sourceType)) throw new LedgerError(`postEntry: unknown sourceType "${sourceType}"`);
  return db.$transaction(async (tx) => {
    const closed = await tx.postingPeriod.findFirst({ where: { farmId, yearMonth: yearMonthOf(date), status: 'CLOSED' } });
    if (closed) {
      throw new LedgerError(
        `cannot post into ${closed.yearMonth} — that period is CLOSED${closed.closedAt ? ` (locked on ${new Date(closed.closedAt).toISOString().slice(0, 10)})` : ''}. Ask the owner to reopen the period first.`,
        'PERIOD_CLOSED'
      );
    }
    const entry = await tx.journalEntry.create({
      data: {
        farmId,
        date,
        memo,
        sourceType,
        sourceId,
        status: 'POSTED',
        userId,
        actor,
        lines: { create: lines.map((l) => ({ accountCode: l.accountCode, debitPaise: assertPaise(l.debitPaise ?? 0n), creditPaise: assertPaise(l.creditPaise ?? 0n), memo: l.memo ?? null })) },
      },
      include: { lines: true },
    });
    await tx.activityLog.create({
      data: { farmId, userId, actor: actor || 'system', action: 'ledger.post', detail: `${memo} · entry #${entry.id} · ${lines.length} legs` },
    });
    return entry;
  });
}

// Reverse a POSTED entry: new counter-entry + original flipped to REVERSED.
// The reversedById @unique constraint makes double-reversal physically impossible.
export async function reverseEntry(db, { entryId, userId = null, actor = null, memo = null }) {
  return db.$transaction(async (tx) => {
    const orig = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: true } });
    if (!orig) throw new LedgerError(`entry #${entryId} not found`, 'LEDGER_NOT_FOUND');
    if (orig.status !== 'POSTED') throw new LedgerError(`entry #${entryId} is ${orig.status}; only POSTED entries can be reversed`, 'LEDGER_STATE');
    const rev = await tx.journalEntry.create({
      data: {
        farmId: orig.farmId,
        date: new Date(),
        memo: memo ?? `Reversal of entry #${orig.id}: ${orig.memo}`,
        sourceType: orig.sourceType,
        sourceId: orig.sourceId,
        status: 'POSTED',
        userId,
        actor,
        lines: { create: reversalLines(orig.lines) },
      },
      include: { lines: true },
    });
    await tx.journalEntry.update({ where: { id: orig.id }, data: { status: 'REVERSED', reversedById: rev.id } });
    await tx.activityLog.create({
      data: { farmId: orig.farmId, userId, actor: actor || 'system', action: 'ledger.reverse', detail: `entry #${orig.id} reversed by #${rev.id}` },
    });
    return rev;
  });
}

// Pure — aggregate raw line rows into a trial balance (debit-positive balances).
export function trialBalanceFromLines(rows) {
  const by = new Map();
  let totalDebitPaise = 0n;
  let totalCreditPaise = 0n;
  for (const r of rows) {
    const debit = assertPaise(r.debitPaise ?? 0n, 'row.debitPaise');
    const credit = assertPaise(r.creditPaise ?? 0n, 'row.creditPaise');
    const code = r.accountCode;
    const cur = by.get(code) || { accountCode: code, debitPaise: 0n, creditPaise: 0n, balancePaise: 0n };
    cur.debitPaise += debit;
    cur.creditPaise += credit;
    cur.balancePaise = cur.debitPaise - cur.creditPaise;
    by.set(code, cur);
    totalDebitPaise += debit;
    totalCreditPaise += credit;
  }
  return {
    accounts: [...by.values()].sort((a, b) => (a.accountCode < b.accountCode ? -1 : 1)),
    totalDebitPaise,
    totalCreditPaise,
    balanced: totalDebitPaise === totalCreditPaise,
  };
}

// Farm trial balance over POSTED entries, optionally date-bounded.
export async function trialBalance(db, farmId, { from, to } = {}) {
  const rows = await db.journalLine.findMany({
    where: {
      entry: {
        farmId,
        status: 'POSTED',
        ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
    },
    select: { accountCode: true, debitPaise: true, creditPaise: true },
  });
  return trialBalanceFromLines(rows);
}
