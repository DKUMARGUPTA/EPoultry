// TaulCam ERP Phase B — the ONE integration point from stock moves to the
// double-entry ledger (docs/erp-roadmap.md Phase B). Classification lives in
// lib/inventory/stock.js (postingLinesForMove, per skills/accounts event map);
// this module only wires it to the posting path (lib/ledger/postEntry.js).
//
// Nil-cost events (egg production lots, zero-cost backfills) are subledger-only:
// postingLinesForMove returns null and NO journal entry is created — the GL 1130
// stays 0 until the owner's Phase D valuation decision, so inventory value and
// GL reconcile at zero. Never post a 0/0 entry "for completeness".
//
// Two entry points, same invariants:
//   postMoveToLedger(db, ...)     — opens its own $transaction (standalone use)
//   postMoveToLedgerCore(tx, ...) — composes inside a caller's $transaction
//                                   (Phase B generators: moves + posting atomic)

import { postEntry, postEntryCore } from '../ledger/postEntry.js';
import { postingLinesForMove } from './stock.js';

export function buildMovePosting({ moveKind, lotKind, costPaise, memo = null }) {
  return postingLinesForMove({ moveKind, lotKind, costPaise, memo });
}

// Aggregate posting for a generator run: several allocations of ONE source
// (e.g. a day's feed consumed across 3 FIFO lots) are one financial fact — one
// balanced entry, not one per lot. All allocations share the kind's accounts.
export function buildAggregatedPosting({ moveKind, lotKind, totalCostPaise, memo = null }) {
  return postingLinesForMove({ moveKind, lotKind, costPaise: totalCostPaise, memo });
}

export async function postMoveToLedgerCore(tx, args) {
  const lines = buildMovePosting(args);
  if (!lines) return null;
  return postEntryCore(tx, {
    farmId: args.farmId,
    date: args.date,
    memo: args.memo || `Stock ${String(args.moveKind).toLowerCase()} · ${args.lotKind}`,
    sourceType: 'STOCK_MOVE',
    sourceId: args.moveId ?? null,
    userId: args.userId ?? null,
    actor: args.actor ?? null,
    lines,
  });
}

export async function postMoveToLedger(db, args) {
  const lines = buildMovePosting(args);
  if (!lines) return null;
  return postEntry(db, {
    farmId: args.farmId,
    date: args.date,
    memo: args.memo || `Stock ${String(args.moveKind).toLowerCase()} · ${args.lotKind}`,
    sourceType: 'STOCK_MOVE',
    sourceId: args.moveId ?? null,
    userId: args.userId ?? null,
    actor: args.actor ?? null,
    lines,
  });
}
