# ERP Roadmap — Accounts, Inventory, Ledger, Accounting

**Status:** Proposed (owner review pending) · **Written:** 2026-12-28 · **Repo:** TaulCam v7.1.0 (main `072ea65`)

This document is the logical analysis of what the app needs to become a real poultry-farm ERP.
It was produced by studying two reference skills repositories (`mattpocock/skills`,
`anthropics/knowledge-work-plugins`) and auditing every model, API route and lib module in
this repo. The working discipline that goes with it lives in [`skills/`](../skills/README.md)
and [`AGENTS.md`](../AGENTS.md) — every future agent session on ERP work must run through those.

---

## 1. Where the app stands today (audited 2026-12-28)

**Already real and working:**

| Area | Evidence | Notes |
|---|---|---|
| Tenancy + RBAC | `Farm`, `User`, `Session`; `user.farmId` scoping, `canAccessFarm()`, `logActivity()` audit trail | Solid foundation — every ERP model must inherit it |
| Operations | `Shed`, `Flock`, `DailyEntry` (mortality / weight / feed), `VaccineTask`, `FeedPhase` | DailyEntry already records **feed issued per flock per day** — this is a consumption event that inventory + ledger can post from |
| Production | `EggRecord` (farm+date unique), `AnalysisResult`, `DiseaseScan`, `AudioScan` | Egg collection is a stock-in event for an eggs inventory; sales will be the stock-out |
| AI/CV | `engine.js`, `Calibration` (Teach Mode, PR #2), engine-service | Out of ERP scope |
| Platform | `AppSetting`, `plans.js`, `rate-limit.js`, CI gate (schema parity + DB-free suites + build) | ERP features must fit the plan/feature gate and CI model |

**What is missing (the actual ERP gap):**

1. **No ledger.** Nothing records money. Feed purchases, medicine purchases, chick costs,
   egg/bird sales, labour — none of it is captured anywhere as financial facts.
2. **No inventory.** `DailyEntry.feedKg` assumes feed appeared by magic; `VaccineTask` assumes
   doses exist. There is no stock lot, no purchase record, no expiry tracking (FEFO), no waste.
3. **No accounts.** No chart of accounts, so there is no consistent place for any of the above
   to post to.
4. **No accounting workflow.** No vouchers, no day-book, no month-end close, no P&L, no GST
   invoice for egg/bird sales, no farmer/vendor payables.

The gap is not "add a reports page". The gap is a **double-entry core** that every module
posts into, with inventory and payables/receivables as subledgers that reconcile to it.

## 2. Target architecture (one core, three subledgers)

```
                 ┌──────────────────────────────┐
  DailyEntry ───▶│  LEDGER (double-entry core)  │◀─── Vouchers / payments
  EggRecord ────▶│  JournalEntry + JournalLine  │      (manual + generated)
  StockMove ────▶│  immutable, farm-scoped      │
                 └──────────┬───────────────────┘
                            │ reconciles to
        ┌───────────────────┼────────────────────────┐
   INVENTORY           PAYABLES/RECEIVABLES       ACCOUNTS
   StockLot/Move       Party / Bill / Payment     ChartOfAccounts
   (FEFO/FIFO)         (settlements, invoices)    (COA template per farm)
```

**Ground rules baked into every phase:**

- **Money = integer paise** in `BigInt` columns via a small `lib/money.js` (all arithmetic in
  BigInt, one formatter). Floats are banned for money; Prisma `Decimal` is banned because it
  maps to FLOAT on SQLite, which would break schema parity with Postgres.
- **Quantities = integer base units** (grams for feed, doses/tablets for medicine, pieces for
  eggs/birds). Same parity argument.
- **Ledger lines are immutable.** Corrections are reversal entries, never UPDATE/DELETE.
  Posting periods can be locked (closed) so closed months cannot drift.
- **Every posting carries** `farmId`, `userId`, an `ActivityLog` entry, and a source reference
  (`sourceType`/`sourceId`) so any line can be traced back to the DailyEntry / StockMove /
  Invoice that caused it.
- **Trial balance, stock-on-hand, payables ageing** are SQL aggregates, never JS loops over rows.
- **GST rates are never hardcoded as facts.** Implement against a `TaxRate` table the owner
  verifies against current CBIC notifications; the code never assumes a rate.

## 3. Phased plan (each phase ships green CI)

### Phase A — Ledger core + Chart of Accounts (foundation, minimal UI)

- Models: `LedgerAccount` (code, name, type ASSET/LIABILITY/EQUITY/INCOME/EXPENSE, farmId —
  platform default template copied per farm on first use), `JournalEntry` (farmId, date, memo,
  sourceType, sourceId, reversedById), `JournalLine` (entryId, accountId, debitPaise BigInt,
  creditPaise BigInt), `PostingPeriod` (farmId, yearMonth, status).
- API: create account; create balanced entry (reject Σdebit ≠ Σcredit); trial balance endpoint
  (SQL GROUP BY account); period lock/unlock (OWNER only).
- Tests: DB-free suite `test-ledger.mjs` (balance validation, reversal math, trial-balance
  aggregation, period lock) added to the CI set; schema parity for both schema files.
- **Decision point for owner:** CoA numbering (proposal: 1000 assets / 2000 liabilities /
  3000 equity / 4000 income / 5000 expenses, 4 digits, farm may extend).

### Phase B — Inventory (feed, medicine, vaccine, eggs)

- Models: `StockLot` (farmId, itemCode, kind FEED/MEDICINE/VACCINE/EGG, unit GRAM/DOSE/
  TABLET/PIECE, qtyIn, unitCostPaise, supplierName, lotNo, expiryDate nullable), `StockMove`
  (lotId, kind IN/OUT/ADJUST/WASTE, qty, sourceType/sourceId, date, userId).
- Rules: stock-on-hand = Σ moves per item (never a mutable quantity column); FEFO enforced for
  MEDICINE/VACCINE (earliest expiry consumed first, threshold warnings), FIFO costing for FEED
  (per-lot unit cost); `DailyEntry.feedKg` becomes a generated OUT move in grams; `VaccineTask`
  completion consumes doses; egg collection creates EGG IN moves.
- Postings: every IN/OUT move generates a balanced journal pair (inventory asset ↔ payable or
  consumption expense) through one integration point (`lib/ledger/postFromMove.js`).
- Tests: `test-inventory.mjs` DB-free (FEFO ordering, FIFO cost, negative-stock rejection,
  rounding), plus route smoke coverage.
- **Decision point for owner:** minimum-stock / reorder alerts (yes/no, per-item or per-shed).

### Phase C — Parties: farmer accounts, vendor bills, vouchers, day-book  ← SHIPPED 2026-12-28

- Models: `Party` (farmId, kind FARMER/VENDOR/OTHER, name, phone, gstin optional,
  openingBalancePaise), `Bill` (partyId, lines JSON, totalPaise, gstPaise, dueDate, status),
  `Payment` (partyId, amountPaise, mode CASH/UPI/BANK/CHEQUE, refNo, date); a manual voucher is
  a `JournalEntry` with `sourceType='voucher'`.
- Farmer settlement posting: when a flock closes, integration cost / incentive / recovery
  becomes a journal entry against Farmer Payable — daily data finally turns into money the
  integrator owes.
- UI: day-book (filterable journal view), party statement, outstanding list.
- Tests: bill math, payment allocation, party statement balance; DB-free.

### Phase D — Accounting outputs: GST invoices, close, P&L  ← SHIPPED 2026-12-28 (invoice gated on CA-verified TaxRate rows)

- GST invoice for egg/bird sales: `Invoice` (buyer, lines, taxablePaise, taxPaise split
  CGST/SGST/IGST from the `TaxRate` table), printable HTML view. **Rates must be confirmed by
  the owner against the current CBIC notification before first release — the code reads the
  table only.**
- Month-end close checklist (enforced by `skills/accounting/`): all daily entries present →
  inventory valued → subledger-to-GL reconciliation (inventory, parties) → trial balance →
  P&L + balance sheet → period lock.
- Reports: P&L (period vs previous), balance sheet, cash book; all SQL aggregates.

## 4. What the skills model gives us (why this is "permanent")

From `mattpocock/skills`: a **shared language** (glossary) plus a spec-first flow cuts agent
verbosity and misalignment; small composable skills beat one giant process.

From `anthropics/knowledge-work-plugins`: domain plugins with `skills/<name>/SKILL.md` +
`reference/` + `gotchas.md` + a **router** skill — the exact shape needed so every future
agent works accounts/inventory/ledger/accounting the same way.

Installed permanently in this repo:

- `AGENTS.md` — the entry point every agent reads (map of skills + repo rules).
- `skills/erp-router` — routes any ERP request to the right skill.
- `skills/accounts`, `skills/ledger`, `skills/inventory`, `skills/accounting` — the four
  disciplines, each with workflows, formats, review checklists and "what not to do".
- `skills/_shared/` — conventions, glossary, gotchas (the repo-wide invariants).

Rule going forward: **no ERP code lands without the relevant skill's checklist having been
run**, and WORKLOG records which skill was used.

## 5. Owner decisions — RESOLVED 2026-12-28

| Decision | Owner's call | Consequence |
|---|---|---|
| Phase A (ledger core) | **APPROVED** | Built this session: `JournalEntry`/`JournalLine` models (both schemas, parity green), `lib/money.js`, `lib/ledger/postEntry.js` (post / reverse / trial balance), `scripts/test-ledger.mjs` (+ SQLite integration lane), CI lanes added |
| GST invoicing scope | **BIRD SALES ONLY first** | `TaxRate` model is data-driven (farmId-null platform defaults; rates set/verified by the farm's CA — the app never hardcodes tax law). `lib/gst.js` ships bird-sale invoice math (`buildInvoice`, half-up paise rounding). Egg/manure invoicing stays out of scope until the owner asks |
| Reorder alerts | **NOW** | `lib/inventory/reorder.js` pure engine shipped + fixture-tested today (CRITICAL/LOW/OK/DEAD/NO_DATA, lead-time + safety-stock math, expiry flags). UI/API wiring lands with Phase B `StockLot` — alerts cannot run on stock tables that do not exist yet, so the engine ships first and plugs in |
| Phase B (inventory) | **APPROVED** ("Yes go ahead" 2026-12-28) | Built: `StockLot`/`StockMove` (both schemas, parity green, pushed to Supabase prod additively, 0 rows), FEFO/FIFO + EGG-newest consumption, exact lot-cost allocation (`lotCostPaise` + per-move `costPaise`, Σ costs == lot cost), idempotent generators (DailyEntry feed, VaccineTask doses, EggRecord production), inventory API + `/inventory` UI, reorder analysis wired to real OUT-move velocity, `test-inventory.mjs` + CI lane. Cost-model refinement recorded in `skills/inventory/SKILL.md` |
| Phase C (parties, bills, payments, settlement, day-book) | **OWNER GO-AHEAD** ("fix all issues and gaps", 2026-12-28) | Shipped same day: Party/Bill/Payment/PostingPeriod (both dialects + prod push, 0 rows), /parties + statements + ageing, day-book + trial balance + vouchers (/books), farmer-settlement posting with the gap gate (absent ≠ zero). Scope recorded: bills are subledger-only (goods post at stock-in; services via owner voucher); payments settle specific bills only (no silent advances); OTHER-kind parties carry no GL postings until the owner asks |
| Phase D (GST invoices, close, P&L/balance sheet) | **OWNER GO-AHEAD** (same session) | Shipped same day: /invoices printable tax invoices for bird sales — rate ONLY from a CA-verified TaxRate row (feature off until then, no defaults), explicit CGST+SGST vs IGST stream (never inferred), per-farm sequential numbering (gapless-within-FY compliance question flagged to the owner), cash-sale posting; month-end close checklist endpoint + lock (PostingPeriod gate on EVERY posting path); P&L + balance sheet with visible A = L + E + retained-result assertion |

Remaining open (owner, non-blocking): CoA numbering tweaks (default proposed in `skills/accounts/SKILL.md`), initial `TaxRate` values sign-off, Phase B start date.

## 6. Next-CV note (owner screenshot, 2026-12-28) — CV-0.1 SHIPPED

The owner's phone runs of the CV-0 demo on the same real broiler-shed photo
(before/after pair: `scripts/cv-fixtures/owner-shed-before-20261228.jpg` +
`owner-shed-20261228.jpg`) confirm the dense-flock fix works (1 → 7 birds) and
exposed the COCO class confusion — white broilers labelled `sheep ×13`, `dog ×2`,
`bear ×2`, `horse ×1`, `teddy bear ×1` vs `bird ×7`.

**CV-0.1 shipped this session:** farm mode = poultry candidate union
(bird + dog/horse/sheep/cow/bear/teddy-bear) with a cross-class NMS so one animal
is never counted twice; count is honestly labelled "≈ poultry candidates · farm
mode". Demo now version-controlled at `public/cv0-bird-count-demo.html` (survives
sandbox recycles; deploy serves it at `/cv0-bird-count-demo.html`). Unit tests
13 (pipeline) + 12 (farm mode) + real-ONNX e2e: no regression. The real fix
remains CV-1 fine-tuning on farm photos.

**CV-0.1 first field result (owner, 2026-12-28 15:51 — `owner-shed-cv01-20261228.jpg`):**
14 ≈ poultry candidates (bird ×8 + dog ×3 + sheep ×2 + bear ×1 — exactly the union
set, zero double counting) on a new shed photo. Exposed the next confusion layer:
household-object labels (`bottle ×4, bowl ×4, apple ×3, vase ×3, cup ×2, donut ×2`)
— a mix of real drinkers/feeders and mislabelled birds. Decision recorded: the
union does NOT absorb object classes (every waterer would become a "bird");
CV-0.1.1 ships an honest "+N ambiguous not counted" hint under the count instead.
True counts stay approximate until **CV-1 fine-tuning** — for which the owner is
asked to collect ORIGINAL shed photos (not screenshots), 50–100 varied shots
(distances, light, densities), as the labelled training set.
