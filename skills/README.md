# EPoultry Agent Skills — ERP discipline plugin

Permanent, in-repo agent skills for all ERP work (accounts, inventory, ledger, accounting).
Modeled on `mattpocock/skills` (composable engineering skills, shared language, AGENTS.md
pointer) and `anthropics/knowledge-work-plugins` (domain plugin: SKILL.md + reference +
gotchas + router). Installed in this repo so every future agent session runs ERP work the
same way. Entry point: [`AGENTS.md`](../AGENTS.md).

## Skills

| Skill | Description |
|---|---|
| [`erp-router`](erp-router/SKILL.md) | Routes any ERP request to the right skill; owns the composite flows and hard gates |
| [`accounts`](accounts/SKILL.md) | Chart of accounts + posting classification: every business event's debit/credit legs |
| [`ledger`](ledger/SKILL.md) | Double-entry core: immutable lines, reversals, trial balance, reconciliation, period lock |
| [`inventory`](inventory/SKILL.md) | Stock subledger: lots and moves, FEFO/FIFO, valuation, consumption generators, reorder |
| [`accounting`](accounting/SKILL.md) | Workflow layer: vouchers, day-book, parties, bills/payments, GST invoices, month-end close |

## Shared references (required reading for all skills)

- [`_shared/conventions.md`](_shared/conventions.md) — tenancy, money/quantities, ledger and
  inventory invariants, schema parity, GST table rule
- [`_shared/glossary.md`](_shared/glossary.md) — the shared domain language (extend it, don't
  invent synonyms)
- [`_shared/gotchas.md`](_shared/gotchas.md) — the known ways books get corrupted

## Example workflows

**Track feed purchases and daily consumption** → `inventory` (lots + moves from
`DailyEntry`) → `ledger` (posting pair) → `accounting` (vendor bill/payment).

**Close a flock with farmer settlement** → `accounting` (settlement from real DailyEntry
chain) → `ledger` (compound entry vs Farmer Payable).

**Sell eggs with a GST invoice** → `inventory` (EGG OUT) + `accounting` (invoice + tax split)
→ `ledger` (revenue + GST Output postings).

**Month-end close** → `accounting` checklist (evidence from `ledger` trial balance +
`inventory` valuation) → period lock.

## The build plan

What gets built, in what order, and which owner decisions are open: [`docs/erp-roadmap.md`](../docs/erp-roadmap.md)
(Phases A–D). Skills define *how* ERP code must be written; the roadmap defines *what* ships
when. No ERP code outside the approved phase.

## House rules for this plugin

- Skills are model-invoked (an agent reaches for them when the task fits); `AGENTS.md` is the
  human/agent entry point that guarantees they are found.
- Adding a rule/step here is a normal docs commit. Changing a *correctness* rule (money
  representation, ledger immutability, tenancy) needs owner approval recorded in WORKLOG.
- When a new ERP term appears repeatedly, add it to the glossary in the same PR that uses it.
- When a mistake is made and caught in review, distill it into `gotchas.md` — gotchas only
  grow.
