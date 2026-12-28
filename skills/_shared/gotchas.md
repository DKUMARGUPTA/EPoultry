# ERP gotchas (the mistakes that corrupt books)

Adapted for this repo from the `anthropics/knowledge-work-plugins` small-business shared
gotchas pattern. Each one has already broken real books somewhere; none of them may be
reintroduced here "just for this feature".

## Absent is not zero

A missing `DailyEntry` is not "no feed used, no mortality". A missing egg record is not "zero
eggs". Missing data must show as **missing** (gap in the day-book, flagged in close checklist),
never as a zero. Treating absence as zero hides real problems and makes close checks pass
falsely. (Same rule the reference repo applies to bank feeds.)

## Floats rot money

`0.1 + 0.2 !== 0.3`. Float paise drift by a few paise per line; a farm with 5,000 journal
lines a month ends up with books that visibly do not balance. All money math is integer paise
in BigInt (`lib/money.js`). No exceptions for "quick calculations" in UI code. Also: JS
`Number` cannot safely hold more than 2^53; BigInt columns must be handled as BigInt end to
end, not casually cast to Number in a `.map()`.

## Mutable stock columns drift

A `quantity` column that code increments/decrements will, eventually, disagree with the moves
that were supposed to produce it. Stock on hand is always `Σ StockMove`. If a report disagrees
with a physical count, the fix is an ADJUST move (with a reason), never editing a number.

## Posted lines are history

Updating or deleting a posted journal line destroys the audit trail and breaks reconciliation
forever. Corrections are reversals. Even "obvious typos from 2 minutes ago" get reversed.
The API must not expose any route that mutates a `JournalLine`.

## Rounding twice

Round once, where the fact is created. If a GST invoice's CGST and SGST are each rounded
independently, the parts drift from the whole. Always split with `splitPaise()` (largest
remainder) so parts sum exactly. Never round at display time and store the rounded display
value.

## The reconciliation rule

Every subledger (inventory value, party balances) must reconcile to a GL control account. If
someone adds a new inventory kind or party type that posts to a hardcoded account code, the
books stop reconciling the day a COA code changes. Postings reference accounts by resolved
`LedgerAccount.id`, never by string code.

## Tenant leakage

ERP data is the most sensitive data in the product (money, GSTIN, party phones). Any new
endpoint must follow `user.farmId` scoping from its first commit — retro-fitting tenancy onto
a working feature is how leaks ship. Cross-farm access = 404.

## GST rates are facts, not guesses

Never hardcode a tax rate into code, even a "well-known" one. Rates live in `TaxRate` rows the
owner verifies against the current CBIC notification. A wrong hardcoded rate produces illegal
invoices; that is a legal bug, not a cosmetic one.

## Idempotency of generated postings

`DailyEntry.feedKg` → stock OUT → journal entry is a chain of generators. Any of them running
twice (retry, re-deploy, user double-submit) must not double-post. Every generated row is
keyed on `sourceType` + `sourceId` with an upsert. This bit the app once already (seed re-run
guard, commit `c9ea256`) — the pattern is decided; copy it.

## SQLite dev vs Postgres prod

Dev runs SQLite; prod is Supabase Postgres. Behaviour differs: type mapping (BigInt, dates),
case-insensitivity, transaction isolation. Anything beyond trivial CRUD gets a smoke check
against both (the parity script checks schema, not runtime). Never rely on Postgres-only SQL
in a report without a SQLite fallback path or a documented exception.

## Closing a period is a door that swings one way

Once a period is closed, nothing posts into it. If code creates a back-dated entry (a bill
entered late for last month) into a closed period, it must be rejected with a clear message
and an owner-level reopen path — not silently re-dated into the current period, which quietly
misstates both months.
