---
name: accounting
description: Accounting workflow layer for EPoultry — vouchers, day-book, parties (farmer/vendor), bills and payments, GST invoices, farmer settlement posting, and the month-end close checklist. Use when building bill/payment/settlement/invoice features, running or reviewing a month-end close, or answering "what do we owe / what is owed to us".
---

# Accounting — vouchers, parties, invoices, close

This is the workflow layer above the ledger (`ledger` skill) and the inventory subledger
(`inventory` skill): the human-facing flows — bills to pay, money received, invoices raised,
farmer settlements, and the monthly close that turns all of it into trustworthy statements.

## Parties, bills, payments (Phase C)

- `Party { farmId, kind: FARMER|VENDOR|OTHER, name, phone?, gstin?, openingBalancePaise }` —
  party balances live in subledger accounts (2010 Farmer Payable, 2020 Vendor Payable) and
  must reconcile to the GL monthly (`ledger` skill's reconciliation table).
- `Bill` (vendor invoice received): lines with taxable/tax paise, status OPEN/PARTIAL/PAID;
  **bill math is paise BigInt**, GST from `TaxRate` (never hardcoded — gotcha).
- `Payment` (money out/in): amountPaise, mode CASH/UPI/BANK/CHEQUE, refNo; allocations against
  bills/flocks via `splitPaise()` so allocated parts always sum to the payment.
- A payment that exceeds open bills is rejected, not silently turned into an advance —
  advances are explicit (owner-approved) party opening balances.

## Vouchers and day-book

- A manual voucher is a `JournalEntry` with `sourceType='voucher'`, created through the
  `ledger` skill's `postEntry` path, OWNER role only (ADMIN+ may propose drafts if the owner
  asks for it later — do not build approval chains preemptively).
- Day-book = chronological posted entries for a range, filterable by account/party/source;
  every row links its source (`daily-entry:42`, `bill:12`, `stock-move:7`, `voucher`).

## Farmer settlement posting (Phase C)

When a flock closes, the settlement (integration cost, incentive, recoveries — formula owned
by the business, not this repo) posts as one compound entry: debit the cost/incentive/recovery
lines (per the `accounts` map), credit Farmer Payable (2010). Rules:

- The settlement calculation inputs (weight gained, FCR, mortality) come from the flock's
  real `DailyEntry` chain — if days are missing, the settlement page shows the gap and blocks
  (absent is not zero; a settlement computed on partial data overpays or underpays).
- One settlement per flock close, idempotent (`settlement:flockId`), reversible only by OWNER
  with a memo.
- Settlement payment later flows through `Payment` against Farmer Payable.

## GST invoices (Phase D)

- `Invoice` for egg/bird sales: buyer party (or walk-in with name+phone), lines in paise, tax
  from `TaxRate` rows effective on the invoice date; CGST/SGST/IGST split via `splitPaise()`.
- **The initial `TaxRate` table is entered only after Deepak verifies the values against the
  current CBIC notification** (which streams are nil-rated vs taxable is a legal fact this
  repo does not guess). Until then the invoice feature stays feature-flagged off.
- Invoice numbering is per-farm sequential (gapless within a financial year is the owner's
  compliance decision — flag it, don't decide it silently).
- Sale posts per the `accounts` map (Cash/Receivable debit, Sales + GST Output credit) and
  consumes EGG stock (`inventory` skill) — the two must happen together or not at all.

## Month-end close checklist (the close is a ritual; run it in order)

For the month being closed, per farm:

1. **Completeness** — every flock has every `DailyEntry` for the month (gaps listed, not
   zero-filled); every `VaccineTask` completed; egg records present per day.
2. **Inventory** — stock-on-hand value per kind reconciles to GL 1100–1130; WASTE moves have
   memos; expired medicine/vaccine moved out.
3. **Parties** — party subledger balances equal GL control (2010/2020); unallocated payments
   listed and cleared.
4. **Ledger** — trial balance nets to zero; all entries carry `sourceType`/`sourceId`
   (orphans are bugs to fix, not exceptions to allow).
5. **Statements** — P&L (month vs prior) and balance sheet generated; owner reviews.
6. **Lock** — OWNER closes the `PostingPeriod`; after lock, only reversals (with reopen) can
   touch the month.

Run the checklist as a single endpoint/report so close is one action with visible evidence —
not six manual queries (reference repo's close-management pattern).

## Review checklist (any PR in this area)

- [ ] All money paise BigInt via `lib/money.js`; allocations use `splitPaise()`
- [ ] Statuses can't skip (OPEN → PAID without PARTIAL is fine; PAID → OPEN is not — that's a
      reversal/adjustment, not an edit)
- [ ] Settlement blocked on incomplete DailyEntry chains (test exists)
- [ ] GST read from `TaxRate` only; feature flag respected; split sums exactly
- [ ] Day-book links every entry to its source; orphan-entry test exists
- [ ] Close checklist endpoint covers all six steps and is farm-scoped; lock enforced by
      `postEntry`
- [ ] Tenancy + `logActivity('erp.<verb>')` on every mutation

## What not to do

- Do not create invoice/P&L features that hardcode or "default" a GST rate.
- Do not settle a flock on partial data, and do not average over missing days.
- Do not let a payment auto-create a party or an account — dropdowns over existing rows.
- Do not mark a bill paid from a UI toggle; payments create Payment rows, statuses derive.
- Do not run close steps out of order or partially (a locked month with unreconciled
  inventory is worse than an open month).
- Do not report party balances without ageing (0–30 / 31–60 / 61–90 / 90+ days buckets, per
  the reference repo's reconciliation pattern) once Phase C ships — totals alone hide stuck
  money.
