# EPoultry domain glossary (shared language)

Use these exact words in code, UI, tests, commits and WORKLOG entries. When a conversation
introduces a new term, add it here (that is the `domain-modeling` discipline from
`mattpocock/skills`: one shared language so agents stop explaining the same thing 20 ways).

## Farm operations (existing code)

- **Farm** — a tenant. All data is scoped by `farmId`. Owner role sits on the Farm.
- **Shed** — a physical house/building on a farm; flocks run inside sheds.
- **Flock** — one batch of birds placed together in a shed, from placement to disposal. Has a
  unique `DailyEntry` chain by `dayNumber` (day 1 = placement).
- **DailyEntry** — one day's record for a flock: mortality (birds), average weight (kg),
  feed issued (kg). The operational heartbeat of the app. A candidate ERP source event.
- **FCR** (feed conversion ratio) — feed consumed ÷ live weight gained. Computed in
  `lib/growth.js`; golden test: 34 birds / 1.24 kg baseline.
- **FeedPhase** — the farm's own feeding program (e.g. Pre-Starter 10 or 14 days); advice is
  given against it, never against a fixed standard.
- **VaccineTask** — a scheduled/completed vaccination for a flock. Completion will become a
  vaccine stock consumption event (Phase B).
- **EggRecord** — daily egg collection count per farm (unique per farm+date). Will become an
  egg inventory IN event (Phase B) and the basis of egg sales (Phase D).
- **Calibration / Teach Mode** — per-flock weight calibration (`k`, `alpha`, `rSquared`,
  sample areas in px) so photo weight estimates match the farm's own scale (PR #2).

## ERP vocabulary (to be built — roadmap phases A–D)

- **Ledger** — the double-entry core: `JournalEntry` + immutable `JournalLine`s, farm-scoped.
- **JournalLine** — one debit or credit row against a `LedgerAccount` in paise. Immutable.
- **LedgerAccount** — one node of the farm's **Chart of Accounts (COA)**: ASSET / LIABILITY /
  EQUITY / INCOME / EXPENSE, with a stable code.
- **Trial balance** — SQL aggregate of net (debit − credit) per account; must net to zero.
- **Reversal** — a mirrored entry that cancels a posted entry. The only way to "fix" a line.
- **Posting period** — a farm-month (open/closed). Closed periods reject new postings.
- **StockLot** — one purchased/produced quantity of one item with its own unit cost (feed bag
  delivery, vaccine vial box, one day's egg collection).
- **StockMove** — IN / OUT / ADJUST / WASTE against a lot. Stock on hand is always Σ moves.
- **FEFO** — first-expiry-first-out (medicine, vaccine).
- **FIFO** — first-in-first-out costing (feed).
- **Party** — any external account: FARMER (contract grower), VENDOR (feed/medicine supplier),
  OTHER. Balances live in subledger accounts and reconcile to the ledger.
- **Bill** — a vendor's invoice (payable). **Payment** — money out/in against a party.
- **Voucher** — a manual journal entry (no source document), `sourceType='voucher'`.
- **Day-book** — chronological view of all vouchers/entries in a period.
- **Settlement** — money the integrator owes the farmer for a closed flock (integration cost,
  incentive, recoveries). Posts as a journal entry against Farmer Payable.
- **GST invoice** — tax invoice for a sale; totals in paise; tax from the `TaxRate` table.
- **Month-end close** — the checklist in `skills/accounting` ending in a period lock.

## Naming discipline

- Money fields end in `Paise`; quantity fields in their base unit (`qtyGrams`, `qtyDoses`).
- ERP activity-log actions: `erp.<noun>.<verb>` (`erp.bill.create`, `erp.stock.out`).
- API route folders mirror the existing tree (`app/api/ledger/`, `app/api/inventory/`, ...).
- Never introduce synonyms ("account" for `LedgerAccount` vs `Party` vs `User` — say which).
