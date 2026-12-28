---
name: inventory
description: Stock subledger discipline for EPoultry — feed, medicine, vaccine and egg lots, movements (IN/OUT/ADJUST/WASTE), FEFO/FIFO, valuation, consumption posting from DailyEntry/VaccineTask/EggRecord, and reorder analysis. Use when building stock features, debugging stock balances, valuing inventory, or answering "how much feed/medicine is left".
---

# Inventory — lots, movements, FEFO/FIFO

Stock is money the farm already spent. Two failure modes matter: running out (a shed misses
its feed day) and shrinkage (expiry, waste) going invisible. Both are prevented by the same
discipline: every physical fact becomes a move; on-hand is always derived. Grounded rules in
`skills/_shared/conventions.md` and `skills/_shared/gotchas.md` (absent-is-not-zero, mutable
columns drift, idempotent generators) apply in full.

## Model shape (Phase B, `docs/erp-roadmap.md`)

```
StockLot  { id, farmId, kind: FEED|MEDICINE|VACCINE|EGG, itemCode, itemName,
            unit: GRAM|DOSE|TABLET|PIECE, qtyIn, lotCostPaise BigInt (EXACT TOTAL
            of the lot — per-GRAM unit pricing would round), supplierName?, lotNo?,
            expiryDate?, receivedAt, sourceType, sourceId }
StockMove { id, farmId, lotId, kind: IN|OUT|ADJUST|WASTE, qty BigInt,
            costPaise BigInt (this move's exact money share),
            date, sourceType, sourceId, sourceKey?, userId, memo? }
```

On-hand per item = Σ IN + Σ ADJUST(+) − Σ OUT − Σ WASTE over its lots (ADJUST rows carry
signed qty and a mandatory memo). Cost model (built 2026-12-28): a lot carries its exact
TOTAL cost (`lotCostPaise`) because a per-GRAM unit cost cannot exist in integer paise
(₹32.50/kg = 3.25 paise/g). Each consuming move takes a cumulative-exact prefix share of
the lot total (`proportionalCostPaise` in `lib/inventory/stock.js`): Σ move costs over a
lot's life == its lotCostPaise exactly (the last unit absorbs the remainder). Stock VALUE
= lotCost − Σ consuming move costs, which ties GL 1100/1110/1120/1130 to the stock report
with zero drift (asserted in `scripts/test-inventory.mjs`).

## Consumption rules (who consumes what, and how)

- **FEED — FIFO.** `DailyEntry.feedKg` (kg → grams × 1000) generates OUT moves consuming the
  oldest open lots first. Cost posted = Σ(qty × lot unitCost) → debit 5020 Feed Cost / credit
  1100 (the `ledger` skill's posting). Generator is idempotent per `daily-entry:<id>`.
- **MEDICINE / VACCINE — FEFO.** `VaccineTask` completion consumes doses from the lot with the
  earliest `expiryDate` among open lots (ties → oldest received). If no stock exists, the task
  completion must surface "not in stock" to the user rather than silently posting a cost with
  no inventory (absent is not zero).
- **EGG — production IN, sale OUT.** `EggRecord` creates an IN lot (same-day, nil cost, qty
  pieces). Sales consume newest-first (eggs don't store); valuation of eggs at sale is a Phase
  D decision (nil-cost → full sale value to 4010, or allocated cost — owner decides; until
  then, postings follow the `accounts` map's nil-cost row).
- **WASTE is first-class.** Expired vials, broken eggs, spoiled feed get WASTE moves with a
  memo and post to the item's cost account (via the map). Shrinkage that is invisible cannot
  be fixed.

## Reorder analysis (when the owner turns alerts on)

Consumption velocity comes from real OUT moves — never from assumptions:

- **7-day and 28-day daily consumption** per item (both windows; divergence is information —
  a disease-treatment spike is not the new normal, a placement week is not a baseline).
- **Days of cover** = on-hand ÷ the higher of the two velocities (conservative; being early
  is cheap).
- **Reorder point** = lead-time days × 28-day velocity + farm-set safety buffer; below it the
  item appears on the buy list with suggested qty (target cover − on-hand − inbound), rounded
  to the vendor's pack size, with the rupee cost shown (owner decides about cash, not units).
- An item with too little history is reported "not enough history" — no invented stockout
  date (reference repo rule, adopted verbatim).

## Valuation and reconciliation

- Inventory value per kind = Σ over open lots (on-hand × unitCost) — one SQL aggregate; the
  monthly reconciliation ties it to GL 1100/1110/1120/1130 (`ledger` skill's table). Mismatch
  resolution order: find missing/mistyped moves → fix at source → last-resort owner-approved
  adjustment voucher.
- Physical count day (if the farm does one) produces ADJUST moves per discrepancy, each with
  a memo; the count never edits lots directly.

## Review checklist (any PR touching stock)

- [ ] On-hand is derived (no quantity column added anywhere)
- [ ] Negative stock rejected at the API layer with a clear message
- [ ] FEFO for medicine/vaccine, FIFO for feed (ordering test exists)
- [ ] Generated moves idempotent per (sourceType, sourceId); double-run test exists
- [ ] Quantities in base units only; kg→grams conversion happens once, at the boundary
- [ ] WASTE path exists and posts correctly (test with expiry/waste scenario)
- [ ] Posting pair correct per the `accounts` event map; BigInt paise throughout
- [ ] Tenancy: farmId on both models, queries scoped, `logActivity('erp.stock.<verb>')`

## What not to do

- Do not treat a farm's missing daily entry as zero consumption — flag it (close checklist
  uses it too).
- Do not consume from a lot with an expired `expiryDate` without warning; expired stock should
  route through WASTE, not silent FEFO.
- Do not delete or edit moves to "correct" stock — ADJUST with a memo, like physical reality.
- Do not price OUT moves at latest-purchase cost for FEED (that's FIFO's job) or at average
  cost "for simplicity" — per-lot cost is the decided rule.
- Do not build reorder suggestions from `FeedPhase` advice quantities — advice is advice;
  velocity is measured (reference repo: buy what sells, not what the plan hopes).
