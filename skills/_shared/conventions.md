# Shared ERP conventions (read before writing any ERP code)

These are repo-wide invariants. A PR that violates any of them does not merge, regardless of
how correct the rest of it looks. Source of truth for the plan itself: `docs/erp-roadmap.md`.

## Tenancy (inherited from the existing app)

- Every ERP table carries `farmId`. Every query is filtered by `user.farmId`.
- Cross-farm access returns **404**, never 403 (do not leak existence).
- Guard pattern stays as in `app/api/eggs/route.js`: session user → `user.farmId` in `where`
  → `canAccessFarm(user, resource.farmId)` → `logActivity({...})` on every mutation.
- Platform-level data (default COA template, default `TaxRate` values) is `farmId = null`
  rows copied into the farm on first use, following the `AppSetting` precedent
  (`farmId = null` = platform key, set = farm-scoped).

## Money and quantities

- **Money is integer paise** (`*Paise` fields, `BigInt` columns). No Float, no Prisma
  `Decimal` (SQLite parity breaks). All arithmetic through `lib/money.js`:
  `toPaise(rupees)`, `fromPaise(paise)`, `addPaise()`, `splitPaise()` (largest-remainder
  splitter so parts always sum to the whole — used for CGST/SGST and allocations).
- Field naming: `amountPaise`, `unitCostPaise`, `taxablePaise`, `gstPaise`, `debitPaise`,
  `creditPaise`. UI formats via one shared formatter only (₹, Indian digit grouping).
- **Quantities are integer base units**: grams (feed), doses (vaccine), tablets (medicine),
  pieces (eggs, birds). Field naming: `qtyGrams`, `qtyDoses`, `qtyTablets`, `qtyPieces`.
- Rounding happens once, at the boundary where a fact is created (bill line, journal line).
  Intermediate values are never rounded.

## Ledger invariants

- `JournalLine` rows are **immutable**: no UPDATE, no DELETE, ever. Corrections are reversal
  entries (`reversedById` on the entry; the reversal mirrors the original lines swapped).
- Σ `debitPaise` = Σ `creditPaise` per `JournalEntry`, validated at the API layer before
  insert, and re-assertable by a SQL aggregate (an integrity check endpoint/test).
- Every entry carries `sourceType` + `sourceId` (e.g. `daily-entry:42`, `stock-move:7`,
  `bill:12`, `voucher`) so every line is traceable to its cause.
- `PostingPeriod` (farmId, `yearMonth`, status open/closed). Posting into a closed period is
  rejected. Only OWNER can close/reopen. Closing requires the month-end checklist in
  `skills/accounting` to have passed.
- Reports (trial balance, P&L, ageing) are SQL `GROUP BY` aggregates. Never load all lines
  into JS and reduce.

## Inventory invariants

- Stock on hand is **always derived** as Σ of `StockMove` rows per item/lot. There is no
  mutable `quantity` column to drift.
- An OUT/ADJUST/WASTE move that would take stock negative is rejected at the API layer.
- FEFO (first-expiry-first-out) for MEDICINE and VACCINE; FIFO (first-lot-first-out, per-lot
  cost) for FEED. EGG lots are same-day production lots; sales consume newest first.
- WASTE is a first-class move kind (expired medicine, broken eggs, spilled feed): silent
  shrinkage is how books stop matching reality.
- Every generated move (from `DailyEntry.feedKg`, `VaccineTask`, `EggRecord`) is idempotent:
  re-running the generator for the same source must not double-post (upsert keyed on
  `sourceType` + `sourceId`).

## Schema and CI parity

- Any schema change lands in **both** `prisma/schema.prisma` (SQLite) and
  `prisma/schema.postgres.prisma` (Postgres) in the same commit. `npm run test:parity` and
  `scripts/check-schema-parity.sh` must stay green.
- New pure logic gets a DB-free suite (`scripts/test-<area>.mjs`) wired into CI, matching the
  existing suites (`test-math`, `test-engine`, `test-image-quality`, ...).
- Indexes: every `farmId` FK gets an index; composite uniques where the domain demands it
  (precedent: `DailyEntry[flockId, dayNumber]`, `EggRecord[farmId, date]`,
  `Calibration[flockId]`).

## Tax (GST)

- GST lives in a `TaxRate` table (code, description, percent×100 integer, effectiveFrom,
  category). **The code never hardcodes a rate.** Initial table values are entered only after
  the owner confirms them against the current CBIC notification; until then invoice features
  stay behind a feature flag.
- Tax splitting (CGST/SGST vs IGST) uses `splitPaise()` so the parts always sum exactly to the
  tax total; the invoice stores taxable, tax and grand totals in paise.

## Commits, logging, UX strings

- Commit style follows existing history: `feat(scope): ...`, `fix(...): ...`,
  `docs: ...`, `test: ...`. One logical change per commit.
- User-facing strings are plain English (repo convention); the WORKLOG is English; owner
  reports in chat may be Hinglish.
- Every ERP mutation logs `ActivityLog` with action namespaced `erp.<verb>` (e.g.
  `erp.voucher.create`, `erp.stock.out`, `erp.period.lock`).
