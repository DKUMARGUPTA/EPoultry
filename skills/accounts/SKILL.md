---
name: accounts
description: Chart of accounts design and posting classification for EPoultry. Use when creating or extending the COA, deciding which ledger account a new feature posts to, mapping a business event (feed purchase, egg sale, medicine waste) to account codes, or reviewing that a feature's postings land in the right accounts.
---

# Accounts — Chart of Accounts & Posting Classification

Every rupee that moves must land in a named account, and the name must mean the same thing
every time. This skill owns the COA and the classification of business events into it.

## The farm COA template

A farm's COA is copied from the platform template (farmId-null rows) on first use, then the
farm may extend it (never rename platform codes). Proposed numbering (owner decision pending,
`docs/erp-roadmap.md` §5.2):

| Range | Type | Examples (poultry integrator / farm) |
|---|---|---|
| 1000–1999 | ASSET | 1010 Cash-in-hand, 1020 Bank, 1100 Feed Inventory, 1110 Medicine Inventory, 1120 Vaccine Inventory, 1130 Eggs Inventory, 1200 Farmer Receivable (advance), 1300 Vendor Payable*, 1400 GST Input* |
| 2000–2999 | LIABILITY | 2010 Farmer Payable (settlement due), 2020 Vendor Payable, 2100 GST Output, 2200 Owner Capital Drawings |
| 3000–3999 | EQUITY | 3010 Owner Capital |
| 4000–4999 | INCOME | 4010 Egg Sales, 4020 Bird Sales (live), 4030 Manure Sales, 4900 Other Income |
| 5000–5999 | EXPENSE | 5010 Chick Cost, 5020 Feed Cost (consumed), 5030 Medicine Cost, 5040 Vaccine Cost, 5050 Labour, 5060 Litter & Utilities, 5070 Mortality Loss (valuation write-off), 5900 Other Expense |

\* contra-asset/liability presentation details are settled at Phase C/D implementation; the
ranges are stable from Phase A so code can rely on them.

## Rules

1. **Accounts are created, never renamed or repurposed.** A code that meant Feed Inventory
   last month cannot mean something else this month. Retire an account by stopping use
   (optionally flag inactive), never by reusing its code.
2. **Postings resolve `LedgerAccount.id`** from the code at posting time and store the id.
   Never store code strings in journal lines.
3. **Every new feature states its postings in the spec** before code: "this feature posts
   debit X / credit Y when <event> happens, with <sourceType>". A feature without stated
   postings does not get built. This is the `to-spec` discipline from `mattpocock/skills`
   applied to ERP.
4. **One event, one classification.** Feed delivered ≠ feed consumed: the purchase posts
   inventory in (asset) + vendor payable; the daily consumption posts feed cost (expense) +
   feed inventory out. Do not merge the two into one posting "to keep it simple" — that is
   how inventory value and expense both become wrong.
5. **Mortality is an operational fact, not automatically a financial one.** Birds dying does
   not itself post money; it changes flock metrics. Only valuation events (write-off of
   allocated cost, if the farm capitalizes bird cost) post to 5070 — a Phase D decision, not
   a Phase A one. Do not invent postings the owner has not approved.

## Event → posting map (v1, grows as phases ship)

| Event (sourceType) | Debit | Credit |
|---|---|---|
| `stock-in` (feed/medicine/vaccine purchase) | Inventory (1100/1110/1120) | Vendor Payable (2020) or Cash/Bank |
| `stock-out` (daily feed consumption from `DailyEntry`) | Feed Cost (5020) | Feed Inventory (1100) |
| `stock-out` (vaccine task completion) | Vaccine Cost (5040) | Vaccine Inventory (1120) |
| `stock-waste` | Expense of the item's kind (5020/5030/5040) | Inventory of the item |
| `egg-collect` (from `EggRecord`) | Eggs Inventory (1130) | — (production lot at nil cost; valuation at sale/consume, Phase D decision) |
| `sale` (eggs/birds, Phase D) | Cash/Bank or Receivable | Egg/Bird Sales (4010/4020) + GST Output (2100) |
| `bill` / `payment` (Phase C) | Vendor Payable / Cash | Cash / Vendor Payable |
| `settlement` (Phase C) | Integration Cost / Incentive / Recovery lines | Farmer Payable (2010) |
| `voucher` (manual, Phase C) | whatever the entry says — reviewed by OWNER role before posting | |

## Review checklist (before any PR that adds postings)

- [ ] Every posting stated in the spec, and matches the event → posting map above (or the map
      was extended deliberately, in the same PR, with owner sign-off for income/expense rows)
- [ ] Amounts in paise via `lib/money.js`; no rounding before the journal line
- [ ] Σdebit = Σcredit enforced at the API layer; reversal path exists if the event is
      cancellable
- [ ] `sourceType`/`sourceId` set; `logActivity('erp.<event>')` fires
- [ ] New accounts added to the platform template in BOTH schema files + seed (dev-guarded)
- [ ] DB-free test asserts the classification (debit/credit accounts + amounts) for at least
      the happy path and one edge (nil-cost production lot, partial quantity)

## What not to do

- Do not create a new account per feature ("Marketing-from-scan-page") — extend the map, not
  the COA, unless the owner approves a new line of business.
- Do not post directly to INCOME/EXPENSE from inventory events — inventory events move assets;
  expense/income recognition happens at the defined points (consumption, sale).
- Do not let the UI pick accounts by free-text — dropdowns over the farm's COA rows only.
- Do not skip the glossary: "account" alone is ambiguous (`LedgerAccount` vs `Party` vs
  `User`); write the full term.
