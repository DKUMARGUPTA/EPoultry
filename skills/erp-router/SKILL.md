---
name: erp-router
description: Router for all ERP work in EPoultry (accounts, inventory, ledger, accounting, money, stock, bills, payments, GST, month-end close). Use whenever a task touches financial or stock data — building features, debugging balances, writing reports, or answering "how do we record X" questions.
---

# ERP Router

Everything ERP in this repo goes through the shared invariants first, then the one skill that
owns the discipline being touched. Read `skills/_shared/conventions.md` and
`skills/_shared/gotchas.md` before writing any ERP code, always — every skill below assumes
them, and skipping them is how books get corrupted.

## Route by task

| The task mentions | Go to | Why |
|---|---|---|
| chart of accounts, account codes, "which account does this post to", classifying an amount | [`accounts`](../accounts/SKILL.md) | COA design and posting classification |
| journal entry, debit, credit, trial balance, GL, reversal, period lock, "books don't balance" | [`ledger`](../ledger/SKILL.md) | double-entry core discipline |
| feed, medicine, vaccine, eggs, stock, lot, expiry, FEFO, FIFO, waste, reorder, valuation | [`inventory`](../inventory/SKILL.md) | stock subledger discipline |
| voucher, bill, payment, party, day-book, GST invoice, settlement, month-end close, P&L | [`accounting`](../accounting/SKILL.md) | workflow and output layer |

## Composite flows (touch more than one skill)

Real ERP features usually cross disciplines. Work them in dependency order — core before
subledger, subledger before workflow:

- **"Record feed purchases and track stock"** → `inventory` (lots + moves) then `ledger`
  (the posting pair) then, if bills are involved, `accounting` (party payable).
- **"Farmer settlement at flock close"** → `accounting` (settlement math) then `ledger`
  (posting against Farmer Payable) — inventory/feed consumption should already be posted by
  `inventory`.
- **"Sell eggs with GST invoice"** → `inventory` (EGG OUT moves) + `accounting` (invoice, tax
  split) + `ledger` (revenue + tax payable postings).
- **"Month-end close"** → `accounting` owns the checklist; `ledger` (trial balance) and
  `inventory` (valuation, reconciliation) supply its evidence.

## Where the build plan lives

New ERP capability is not "just add a model" — the phased plan (Phases A–D) and the open
owner decisions are in `docs/erp-roadmap.md`. If a request falls outside the approved phase,
implement nothing beyond the phase; surface the decision to the owner instead, and record it
in WORKLOG.

## Hard gates (all skills)

- Zero-error gate before push: `npm test && npm run test:parity && npm run build`.
- Tenancy: `farmId` scoping + `canAccessFarm` + `logActivity` on every mutation.
- Tests: DB-free suite for new pure logic, wired into CI.
- The shared language: use `skills/_shared/glossary.md` terms exactly; extend the glossary
  when a new term earns its place.
