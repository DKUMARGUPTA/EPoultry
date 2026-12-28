---
name: ledger
description: Double-entry ledger discipline for EPoultry — journal entries, immutable lines, reversals, trial balance, reconciliation, period locks. Use when building or reviewing anything that posts money, debugging unbalanced books, designing reports (trial balance, P&L), or adding a posting integration from another module.
---

# Ledger — the double-entry core

The ledger is the one place every financial fact lands. Operations modules (inventory,
accounting, settlements) are its customers; nothing posts around it. This skill owns the
correctness rules for that core. Grounded invariants live in `skills/_shared/conventions.md`
(money = paise BigInt, immutable lines, SQL aggregates) — they are repeated here only as
checkpoints, not re-litigated.

## Journal entry shape

```
JournalEntry { id, farmId, date, memo, sourceType, sourceId,
               status: POSTED | REVERSED, reversedById?, userId, createdAt }
JournalLine  { id, entryId, ledgerAccountId, debitPaise BigInt, creditPaise BigInt }
PostingPeriod{ farmId, yearMonth 'YYYY-MM', status: OPEN | CLOSED }
```

One line is either a debit or a credit (exactly one side > 0). Two-sided entries (one debit
line + one credit line) are the norm; compound entries (many lines) are allowed when the
event genuinely has many legs (settlements). Both sides must sum equal, enforced before
insert.

## Workflow: adding a posting integration (e.g. from a new module)

1. **Name the event and its legs** with the `accounts` skill's event → posting map. Get the
   classification right first; the ledger code is mechanical once the classification is.
2. **Write the posting function** in one place per module (`lib/ledger/postFrom<Module>.js`),
   taking the source record, resolving `LedgerAccount.id`s, building lines in paise, and
   calling the shared `lib/ledger/postEntry.js` — the only code path that inserts
   `JournalEntry` + `JournalLine`. Never insert entries from route code directly.
3. **Idempotency:** the posting is keyed on (`sourceType`, `sourceId`) — re-running for the
   same source upserts, never duplicates (see gotchas; seed-guard precedent `c9ea256`).
4. **Period gate:** `postEntry` rejects when the entry's date falls in a CLOSED
   `PostingPeriod`. Rejections name the period so users understand the message.
5. **Audit:** `logActivity({ action: 'erp.entry.post' | 'erp.entry.reverse', ... })`.

## Reversals (the only correction mechanism)

- A reversal creates a new entry with the same legs swapped, `memo` referencing the original
  ("Reversal of #123 — wrong amount"), and sets the original's `status=REVERSED`,
  `reversedById=<new>`.
- Reversals obey the period gate of **their own** date. Reversing last month's entry into a
  now-closed period requires an OWNER reopen — the UI says so plainly instead of silently
  re-dating (gotcha: misstating two months).
- No API route mutates or deletes a posted line. There is no "edit entry" — there is reverse
  and re-post.

## Trial balance and reports

- Trial balance: `GROUP BY ledgerAccountId` over lines joined to posted entries in range;
  output = per-account debit total, credit total, net. Grand total must net to zero — expose
  it in the response and assert it in tests, so a broken posting path shows up as a red test,
  not a silently wrong report.
- P&L = net of INCOME − EXPENSE accounts for the range; balance sheet = net of
  ASSET/LIABILITY/EQUITY as of a date. All of it SQL aggregates. Loading all lines into JS is
  a code-review reject.
- Reports filter `status: POSTED` (reversed entries drop out via their status, both entries
  stay in the audit view).

## Reconciliation discipline

Every subledger must tie to a control account, monthly, before close:

| Subledger | Control account | Check |
|---|---|---|
| Inventory on-hand value (Σ moves × lot cost) | 1100/1110/1120/1130 net | equals GL balance per item kind |
| Party balances (Bills − Payments, Phase C) | 2010/2020 net | equals GL balance per party |
| Cash book (Payments by mode) | 1010/1020 | owner's physical/bank count equals book |

Differences are resolved by: find the missing/mistyped source event → fix at the source (new
move/bill) or reverse and re-post — never by a "balancing" adjustment voucher except as an
owner-approved, memo-explained last resort (reference repo's reconciliation categories:
timing / adjustment / investigate).

## Review checklist (any PR touching posting/reporting)

- [ ] All inserts go through `lib/ledger/postEntry.js`; no direct Prisma writes elsewhere
- [ ] Σdebit=Σcredit validated; trial-balance endpoint asserted to net zero in tests
- [ ] Idempotent on (sourceType, sourceId); double-run test exists
- [ ] Period gate honored (incl. the closed-period rejection message)
- [ ] Reversal path tested (reversed entry excluded from trial balance, audit trail intact)
- [ ] BigInt end-to-end (no `Number()` casts on paise); parity files both updated
- [ ] `logActivity` on post and reverse

## What not to do

- Do not store balances as columns ("account.balance") — they drift; balances are queries.
- Do not post from UI/client-supplied account codes; resolve from the farm's COA.
- Do not allow zero-value entries (a 0/0 entry is a data bug, reject it).
- Do not "fix" an unbalanced legacy entry by adjusting a new one without a reversal — the
  audit trail must show the real correction.
- Do not expose delete endpoints for entries or lines, not even for OWNER.
