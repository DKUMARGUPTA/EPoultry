// TaulCam ERP Phase C — party subledger: bills, payments, balances, ageing.
// (skills/accounting/SKILL.md: "balances live in subledger accounts 2010/2020
// and must reconcile to the GL monthly"; skills/_shared/conventions.md: money
// is integer paise BigInt, statuses DERIVE — no mutable status columns.)
//
// Sign convention (payable-positive, documented on Party.openingBalancePaise):
//   payablePaise = openingBalancePaise + Σ bills.totalPaise + Σ payments.IN − Σ payments.OUT
//   > 0 → we owe the party (credit on GL 2010 Farmer / 2020 Vendor Payable)
//   < 0 → the party owes us (explicit owner-approved advances / recoveries)
//
// Bills are SUBLEDGER records (what the vendor invoice says, due dates, who paid
// what when). The GL posting for a goods purchase happens at stock-in; service
// bills reach the GL through an owner-classified voucher. The close checklist
// compares subledger vs GL control and surfaces the difference — differences are
// resolved at the source, never by hiding them (skills/ledger reconciliation).

export class AccountingError extends Error {
  constructor(message, code = 'ACCOUNTING_INVALID') {
    super(message);
    this.name = 'AccountingError';
    this.code = code;
  }
}

export const PARTY_KINDS = ['FARMER', 'VENDOR', 'OTHER'];
export const PAYMENT_MODES = ['CASH', 'UPI', 'BANK', 'CHEQUE'];
export const PAYMENT_DIRECTIONS = ['OUT', 'IN'];

/** Paise BigInt from a stored value that may be BigInt (Prisma) or Number (tests). */
const P = (v) => (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v) || 0)));

/**
 * Validate one payment's allocations against the bills being settled.
 * Rules (skills/accounting): Σ allocations == amountPaise exactly (splitPaise
 * discipline — no unexplained remainders), each allocation > 0 and ≤ the bill's
 * outstanding. A payment that exceeds open bills is REJECTED, not silently
 * turned into an advance — advances are explicit owner-approved opening balances.
 * Returns the normalized allocations: [{billId, amountPaise(BigInt)}].
 */
export function validateAllocations({ amountPaise, allocations, outstandingByBill }) {
  const amount = P(amountPaise);
  if (amount <= 0n) throw new AccountingError('payment amount must be greater than 0');
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw new AccountingError('allocations are required — a payment must settle specific bills', 'ACCOUNTING_ALLOC');
  }
  let sum = 0n;
  const seen = new Set();
  const normalized = allocations.map((a) => {
    const billId = Number(a?.billId);
    if (!Number.isInteger(billId) || billId <= 0) throw new AccountingError('allocation.billId must be a bill id', 'ACCOUNTING_ALLOC');
    if (seen.has(billId)) throw new AccountingError(`bill #${billId} appears twice in the allocations`, 'ACCOUNTING_ALLOC');
    seen.add(billId);
    const paise = P(a?.amountPaise);
    if (paise <= 0n) throw new AccountingError(`allocation to bill #${billId} must be greater than 0`, 'ACCOUNTING_ALLOC');
    const outstanding = outstandingByBill.get(billId);
    if (outstanding === undefined) throw new AccountingError(`bill #${billId} does not belong to this party or farm`, 'ACCOUNTING_ALLOC');
    if (paise > outstanding) {
      throw new AccountingError(
        `allocation ₹${Number(paise) / 100} to bill #${billId} exceeds its outstanding ₹${Number(outstanding) / 100} — overpayments are not auto-converted to advances`,
        'ACCOUNTING_OVERPAY'
      );
    }
    sum += paise;
    return { billId, amountPaise: paise };
  });
  if (sum !== amount) {
    throw new AccountingError(
      `allocated ₹${Number(sum) / 100} ≠ payment ₹${Number(amount) / 100} — allocation parts must sum exactly to the payment`,
      'ACCOUNTING_ALLOC'
    );
  }
  return normalized;
}

/** Derived bill status from what has actually been paid (never stored). */
export function deriveBillStatus({ totalPaise, allocatedPaise }) {
  const total = P(totalPaise);
  const allocated = P(allocatedPaise);
  if (allocated <= 0n) return 'OPEN';
  if (allocated >= total) return 'PAID';
  return 'PARTIAL';
}

/**
 * Allocate a payment across a party's open bills oldest-first (partial fills OK).
 * Pure convenience for UI defaults — the API still validates the result.
 */
export function autoAllocate({ amountPaise, openBills }) {
  let left = P(amountPaise);
  const out = [];
  for (const b of [...openBills].sort((x, y) => new Date(x.date) - new Date(y.date))) {
    if (left <= 0n) break;
    const outstanding = P(b.outstandingPaise ?? b.totalPaise);
    if (outstanding <= 0n) continue;
    const use = outstanding < left ? outstanding : left;
    out.push({ billId: b.id, amountPaise: use });
    left -= use;
  }
  if (left > 0n) {
    throw new AccountingError(
      `open bills cover only ₹${Number(P(amountPaise) - left) / 100} of the ₹${Number(P(amountPaise)) / 100} payment — the excess must be an explicit advance, not a silent one`,
      'ACCOUNTING_OVERPAY'
    );
  }
  return out;
}

/**
 * Party balances from the real rows (all values may be BigInt or Number).
 * Returns per party: payablePaise (signed, payable-positive), billsTotal,
 * paymentsIn/Out, allocated total, open-bill count.
 */
export function partyBalances({ parties, bills, payments }) {
  const byParty = new Map(parties.map((p) => [p.id, {
    id: p.id,
    kind: p.kind,
    name: p.name,
    openingBalancePaise: P(p.openingBalancePaise),
    billsTotalPaise: 0n,
    paymentsOutPaise: 0n,
    paymentsInPaise: 0n,
    allocatedPaise: 0n,
  }]));
  for (const b of bills) {
    const row = byParty.get(b.partyId);
    if (!row) continue;
    row.billsTotalPaise += P(b.totalPaise);
  }
  for (const pay of payments) {
    const row = byParty.get(pay.partyId);
    if (!row) continue;
    if (pay.direction === 'OUT') row.paymentsOutPaise += P(pay.amountPaise);
    else row.paymentsInPaise += P(pay.amountPaise);
    for (const a of JSON.parse(pay.allocations || '[]')) row.allocatedPaise += P(a.amountPaise);
  }
  for (const row of byParty.values()) {
    row.payablePaise = row.openingBalancePaise + row.billsTotalPaise + row.paymentsInPaise - row.paymentsOutPaise;
  }
  return [...byParty.values()];
}

/**
 * Payment allocations per bill — Σ over all payments of the party.
 * Returns Map billId → BigInt allocated.
 */
export function allocatedByBill(payments) {
  const map = new Map();
  for (const pay of payments) {
    for (const a of JSON.parse(pay.allocations || '[]')) {
      const billId = Number(a.billId);
      map.set(billId, (map.get(billId) || 0n) + P(a.amountPaise));
    }
  }
  return map;
}

/**
 * AP/AR ageing of a party's outstanding, from the BILL DATE (as-of now):
 * buckets 0–30 / 31–60 / 61–90 / 90+ days. Totals alone hide stuck money —
 * ageing is mandatory once Phase C ships (skills/accounting).
 * bills must carry their derived outstanding (outstandingPaise).
 */
export function ageingBuckets({ bills, asOf = new Date() }) {
  const DAY = 86400000;
  const buckets = { d0_30: 0n, d31_60: 0n, d61_90: 0n, d90p: 0n };
  for (const b of bills) {
    const outstanding = P(b.outstandingPaise ?? b.totalPaise);
    if (outstanding <= 0n) continue;
    const age = Math.floor((asOf.getTime() - new Date(b.date).getTime()) / DAY);
    if (age <= 30) buckets.d0_30 += outstanding;
    else if (age <= 60) buckets.d31_60 += outstanding;
    else if (age <= 90) buckets.d61_90 += outstanding;
    else buckets.d90p += outstanding;
  }
  buckets.totalPaise = buckets.d0_30 + buckets.d31_60 + buckets.d61_90 + buckets.d90p;
  return buckets;
}

/** GL control account for a party kind (skills/accounts map — no new codes). */
export function controlAccountForParty(kind) {
  if (kind === 'FARMER') return '2010';
  if (kind === 'VENDOR') return '2020';
  return null; // OTHER parties carry no GL postings yet (recorded scope decision)
}
