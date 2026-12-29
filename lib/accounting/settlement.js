// TaulCam ERP Phase C — farmer settlement at flock close.
// (skills/accounting/SKILL.md: the settlement FORMULA is owned by the business,
// not this repo; what this repo owns is the correctness of the posting and the
// completeness gate: "absent is not zero" — a settlement computed on partial
// DailyEntry data overpays or underpays.)
//
// Design (recorded, spec-compliant, no invented COA codes):
//   • The owner builds the settlement as COMPONENTS — each {side, accountCode,
//     description, amountPaise}. side=DEBIT are charges recoverable from the
//     settlement (integration cost, recoveries); side=CREDIT are amounts payable
//     to the farmer (bird share, incentive). Account codes come from the farm's
//     OWN COA (UI dropdown, never free text) — the contra classification is a
//     farm decision, exactly like the manual voucher.
//   • Farmer Payable (2010) takes the OPPOSITE side of the component total, so
//     the entry balances by construction and the payable moves the way the
//     components say. One settlement per flock (idempotent on SETTLEMENT/flockId),
//     reversible only by OWNER with a memo.
//   • GAP GATE: every dayNumber 1..N of the flock's life must have a DailyEntry.
//     Missing days BLOCK the settlement and are listed — not zero-filled.

import { AccountingError } from './parties.js';

export const FARMER_PAYABLE_CODE = '2010';

/** Paise BigInt from a stored value that may be BigInt or Number. */
const P = (v) => (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v) || 0)));

/**
 * Days of the flock's life missing a DailyEntry, as dayNumbers.
 * endDay: last day to require (default = the flock's age in days).
 * A day before the flock started is never required; entries beyond endDay are
 * ignored (not treated as covering other days — dayNumber is the key).
 */
export function settlementGaps({ entries, endDay }) {
  const have = new Set(entries.map((e) => Number(e.dayNumber)));
  const missing = [];
  for (let d = 1; d <= endDay; d++) if (!have.has(d)) missing.push(d);
  return missing;
}

/**
 * Build the compound settlement entry lines from owner components.
 * Returns lines in postEntry shape [{accountCode, debitPaise, creditPaise, memo}].
 *
 * Semantics (recorded — the map row is ambiguous without the owner's formula, so
 * the MECHANICS are fixed and the classification stays owner-chosen):
 *   • DEBIT component (DR contra, e.g. an expense like bird-share payment)
 *     → pairs with CR 2010 → Farmer Payable INCREASES (we owe more).
 *   • CREDIT component (CR contra, e.g. a recovery/income)
 *     → pairs with DR 2010 → Farmer Payable DECREASES (we owe less).
 * The balancing leg takes the OPPOSITE side of the component total, so the entry
 * balances by construction. Throws on: no components, non-positive amounts,
 * non-COA codes, components touching 2010 itself, and a zero net.
 */
export function buildSettlementLines({ components, farmerPartyName = null }) {
  if (!Array.isArray(components) || components.length === 0) {
    throw new AccountingError('settlement needs at least one component line', 'SETTLEMENT_EMPTY');
  }
  let totalDebit = 0n;
  let totalCredit = 0n;
  const lines = components.map((c, i) => {
    const amount = P(c?.amountPaise);
    if (amount <= 0n) throw new AccountingError(`component ${i + 1}: amount must be greater than 0`, 'SETTLEMENT_COMPONENT');
    const code = String(c?.accountCode || '').trim();
    if (!/^\d{4}$/.test(code)) throw new AccountingError(`component ${i + 1}: accountCode must come from the farm's chart of accounts (dropdown, not free text)`, 'SETTLEMENT_COMPONENT');
    if (code === FARMER_PAYABLE_CODE) {
      throw new AccountingError(`component ${i + 1}: Farmer Payable (${FARMER_PAYABLE_CODE}) is the balancing leg — pick the contra account instead`, 'SETTLEMENT_COMPONENT');
    }
    const side = String(c?.side || '').toUpperCase();
    if (side !== 'DEBIT' && side !== 'CREDIT') throw new AccountingError(`component ${i + 1}: side must be DEBIT (charge — payable to farmer increases) or CREDIT (recovery — payable decreases)`, 'SETTLEMENT_COMPONENT');
    const memo = `settlement: ${c?.description || (side === 'DEBIT' ? 'charge' : 'recovery')}${farmerPartyName ? ` — ${farmerPartyName}` : ''}`;
    if (side === 'DEBIT') { totalDebit += amount; return { accountCode: code, debitPaise: amount, creditPaise: 0n, memo }; }
    totalCredit += amount;
    return { accountCode: code, debitPaise: 0n, creditPaise: amount, memo };
  });
  const net = totalDebit - totalCredit; // >0: payable INCREASES (charges outweigh recoveries); <0: decreases
  if (net === 0n) {
    throw new AccountingError('settlement nets to zero — nothing is payable or recoverable; post a plain voucher instead', 'SETTLEMENT_ZERO');
  }
  const payMemo = net > 0n
    ? `farmer settlement — net payable to farmer${farmerPartyName ? ` — ${farmerPartyName}` : ''}`
    : `farmer settlement — net recovery against Farmer Payable${farmerPartyName ? ` — ${farmerPartyName}` : ''}`;
  lines.push(net > 0n
    ? { accountCode: FARMER_PAYABLE_CODE, debitPaise: 0n, creditPaise: net, memo: payMemo }
    : { accountCode: FARMER_PAYABLE_CODE, debitPaise: -net, creditPaise: 0n, memo: payMemo });
  return lines;
}

/** The settlement is payable-positive on 2010 when components net negative. */
export function settlementNetPaise(lines) {
  const pay = lines.find((l) => l.accountCode === FARMER_PAYABLE_CODE);
  if (!pay) return 0n;
  return P(pay.creditPaise) - P(pay.debitPaise); // positive ⇒ we owe the farmer
}
